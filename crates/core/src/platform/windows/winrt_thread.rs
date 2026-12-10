//! The WinRT worker thread. Every WinRT call runs on one dedicated thread
//! initialised for the multithreaded apartment; the caller's thread apartment is
//! never touched (Electron's main thread is a single-threaded apartment owned by
//! Chromium).

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{OnceLock, mpsc};

use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize};

use super::hello::os_error;
use crate::types::CoreError;

pub(super) type Job = Box<dyn FnOnce() + Send + 'static>;

/// Sends `job` to the WinRT thread, starting it on first use.
pub(super) fn run_on_winrt_thread(job: Job) -> Result<(), CoreError> {
    static THREAD: OnceLock<Result<mpsc::Sender<Job>, CoreError>> = OnceLock::new();
    let sender = THREAD
        .get_or_init(start_winrt_thread)
        .as_ref()
        .map_err(Clone::clone)?;
    sender
        .send(job)
        .map_err(|_| CoreError::Internal("the Windows Hello worker thread has stopped".to_owned()))
}

fn start_winrt_thread() -> Result<mpsc::Sender<Job>, CoreError> {
    let (jobs, inbox) = mpsc::channel::<Job>();
    let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), CoreError>>(1);
    std::thread::Builder::new()
        .name("native-biometrics-winrt".to_owned())
        .spawn(move || {
            // SAFETY: called once on this new thread before any WinRT use.
            let init = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(os_error);
            let ok = init.is_ok();
            let _ = ready_tx.send(init);
            if !ok {
                return;
            }
            run_jobs(inbox);
        })
        .map_err(|e| {
            CoreError::Internal(format!(
                "could not start the Windows Hello worker thread: {e}"
            ))
        })?;
    ready_rx.recv().map_err(|_| {
        CoreError::Internal("the Windows Hello worker thread exited during start-up".to_owned())
    })??;
    Ok(jobs)
}

/// Runs jobs in the order sent, until every Sender is dropped (process exit).
fn run_jobs(inbox: mpsc::Receiver<Job>) {
    for job in inbox {
        // A panic in one job must not end the thread and break every later
        // prompt. The job itself answers its caller (hello.rs).
        let _ = catch_unwind(AssertUnwindSafe(job));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panicking_job_does_not_stop_later_jobs() {
        let (jobs, inbox) = mpsc::channel::<Job>();
        let (tx, rx) = mpsc::channel();
        jobs.send(Box::new(|| panic!("a bug inside one job")))
            .unwrap();
        jobs.send(Box::new(move || tx.send("after").unwrap()))
            .unwrap();
        drop(jobs);
        run_jobs(inbox);
        assert_eq!(rx.try_recv(), Ok("after"));
    }
}
