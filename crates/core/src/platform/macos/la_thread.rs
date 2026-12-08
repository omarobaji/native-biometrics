//! The LocalAuthentication thread. Every `LAContext` call (create,
//! `canEvaluatePolicy`, `evaluatePolicy`, `invalidate`) runs on one dedicated
//! thread, so the package never claims that `LAContext` is safe to use from
//! several threads (Apple does not document it as thread-safe), and never
//! blocks the caller: Electron's main thread or a Node.js worker.
//!
//! The mirror of `windows/winrt_thread.rs`, with two differences:
//! - no apartment to initialise, but each job runs inside an autorelease pool,
//!   because this thread has no run loop to drain autoreleased objects;
//! - a job that panics is caught, so one bad request cannot stop every later
//!   prompt in the app. The job itself is still responsible for answering its
//!   caller (MAC-015 completes with an internal error from the reply block).
//!
//! The job loop is plain Rust and compiles on every OS in tests; only the
//! autorelease pool needs macOS.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{OnceLock, mpsc};

use crate::types::CoreError;

pub(super) type Job = Box<dyn FnOnce() + Send + 'static>;

/// A job thread: its sender once started, or why it could not start.
type JobThread = OnceLock<Result<mpsc::Sender<Job>, CoreError>>;

const THREAD_NAME: &str = "native-biometrics-la";

/// Sends `job` to the LocalAuthentication thread, starting it on first use.
#[cfg(target_os = "macos")]
pub(super) fn run_on_la_thread(job: Job) -> Result<(), CoreError> {
    static THREAD: JobThread = OnceLock::new();
    run_on(&THREAD, || start(THREAD_NAME, in_autorelease_pool), job)
}

/// Runs a job inside an autorelease pool, which releases the Objective-C
/// objects the job autoreleased as soon as it returns.
#[cfg(target_os = "macos")]
fn in_autorelease_pool(job: Job) {
    objc2::rc::autoreleasepool(|_| job());
}

/// Sends `job` to `thread`, starting it with `start` on first use. A failed
/// start is remembered: every later call gets the same error.
fn run_on(
    thread: &JobThread,
    start: impl FnOnce() -> Result<mpsc::Sender<Job>, CoreError>,
    job: Job,
) -> Result<(), CoreError> {
    let sender = thread.get_or_init(start).as_ref().map_err(Clone::clone)?;
    sender.send(job).map_err(|_| {
        CoreError::Internal("the LocalAuthentication worker thread has stopped".to_owned())
    })
}

/// Starts a thread that runs each job through `run`, in the order sent, until
/// every sender is dropped (process exit).
fn start(name: &str, run: fn(Job)) -> Result<mpsc::Sender<Job>, CoreError> {
    let (jobs, inbox) = mpsc::channel::<Job>();
    std::thread::Builder::new()
        .name(name.to_owned())
        .spawn(move || {
            for job in inbox {
                // A panic in one job must not end the thread. The panic hook
                // has already reported it; the job answers its own caller.
                let _ = catch_unwind(AssertUnwindSafe(|| run(job)));
            }
        })
        .map_err(|e| {
            CoreError::Internal(format!(
                "could not start the LocalAuthentication worker thread: {e}"
            ))
        })?;
    Ok(jobs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    const WAIT: Duration = Duration::from_secs(5);

    fn run_directly(job: Job) {
        job();
    }

    /// Runs `f` on `thread` and waits for its answer.
    fn ask<T: Send + 'static>(thread: &JobThread, f: impl FnOnce() -> T + Send + 'static) -> T {
        let (tx, rx) = mpsc::channel();
        run_on(
            thread,
            || start(THREAD_NAME, run_directly),
            Box::new(move || {
                let _ = tx.send(f());
            }),
        )
        .unwrap();
        rx.recv_timeout(WAIT).unwrap()
    }

    #[test]
    fn starts_once_and_reuses_the_thread() {
        // An app checks availability, then verifies, then verifies again:
        // one thread for all three, created by the first.
        let thread = JobThread::new();
        let starts = AtomicUsize::new(0);
        let mut ids = Vec::new();
        for _ in 0..3 {
            let (tx, rx) = mpsc::channel();
            run_on(
                &thread,
                || {
                    starts.fetch_add(1, Ordering::SeqCst);
                    start(THREAD_NAME, run_directly)
                },
                Box::new(move || {
                    let current = std::thread::current();
                    let _ = tx.send((current.id(), current.name().map(str::to_owned)));
                }),
            )
            .unwrap();
            ids.push(rx.recv_timeout(WAIT).unwrap());
        }
        assert_eq!(starts.load(Ordering::SeqCst), 1);
        assert!(ids.windows(2).all(|pair| pair[0] == pair[1]), "{ids:?}");
        assert_eq!(ids[0].1.as_deref(), Some("native-biometrics-la"));
        assert_ne!(ids[0].0, std::thread::current().id());
    }

    #[test]
    fn a_panicking_job_does_not_stop_later_jobs() {
        // A bug in one request's reply handling must not leave every later
        // "Unlock with Touch ID" click hanging.
        let thread = JobThread::new();
        let (tx, rx) = mpsc::channel::<&str>();
        let first = tx.clone();
        run_on(
            &thread,
            || start(THREAD_NAME, run_directly),
            Box::new(move || {
                let _ = first.send("before");
                panic!("a bug inside one job");
            }),
        )
        .unwrap();
        assert_eq!(rx.recv_timeout(WAIT).unwrap(), "before");
        assert_eq!(ask(&thread, || "after"), "after");
    }

    #[test]
    fn jobs_run_in_the_order_sent() {
        // availability() is queued before verify(): the check must answer first.
        let thread = JobThread::new();
        let (tx, rx) = mpsc::channel();
        for n in 0..100 {
            let tx = tx.clone();
            run_on(
                &thread,
                || start(THREAD_NAME, run_directly),
                Box::new(move || {
                    let _ = tx.send(n);
                }),
            )
            .unwrap();
        }
        let order: Vec<i32> = (0..100).map(|_| rx.recv_timeout(WAIT).unwrap()).collect();
        assert_eq!(order, (0..100).collect::<Vec<_>>());
    }

    #[test]
    fn a_failed_start_is_remembered() {
        // If the OS refuses a new thread, every call answers the same error
        // instead of trying again on each click.
        let thread = JobThread::new();
        let fail = || Err(CoreError::Internal("no threads left".to_owned()));
        let first = run_on(&thread, fail, Box::new(|| {}));
        let second = run_on(
            &thread,
            || start(THREAD_NAME, run_directly),
            Box::new(|| {}),
        );
        assert_eq!(first, second);
        assert!(matches!(first, Err(CoreError::Internal(ref m)) if m == "no threads left"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn la_thread_runs_jobs_in_an_autorelease_pool() {
        // The real thread, with its autorelease pool: a job using Foundation answers.
        let (tx, rx) = mpsc::channel();
        run_on_la_thread(Box::new(move || {
            let text = objc2_foundation::NSString::from_str("native-biometrics");
            let _ = tx.send(text.to_string());
        }))
        .unwrap();
        assert_eq!(rx.recv_timeout(WAIT).unwrap(), "native-biometrics");
    }
}
