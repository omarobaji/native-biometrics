//! Exactly-once delivery of a result to a callback, from any thread.
//!
//! The OS completion, a cancel and a shutdown can race. Whoever arrives first
//! delivers; everyone else is told "already delivered" and does nothing.

use std::sync::{Arc, Mutex, PoisonError};

type Callback<T> = Box<dyn FnOnce(T) + Send + 'static>;

/// A cloneable handle that runs its callback at most once.
pub(crate) struct Completion<T> {
    slot: Arc<Mutex<Option<Callback<T>>>>,
}

impl<T> Clone for Completion<T> {
    fn clone(&self) -> Self {
        Self {
            slot: Arc::clone(&self.slot),
        }
    }
}

impl<T> std::fmt::Debug for Completion<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Completion")
            .field("pending", &self.is_pending())
            .finish()
    }
}

impl<T> Completion<T> {
    pub(crate) fn new(callback: impl FnOnce(T) + Send + 'static) -> Self {
        Self {
            slot: Arc::new(Mutex::new(Some(Box::new(callback)))),
        }
    }

    /// Delivers `value` if nothing was delivered yet. Returns `true` if it delivered.
    pub(crate) fn complete(&self, value: T) -> bool {
        // A poisoned lock only means another thread panicked while holding it;
        // the Option inside is still valid, so keep going instead of panicking.
        let callback = self
            .slot
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        match callback {
            Some(callback) => {
                callback(value);
                true
            }
            None => false,
        }
    }

    /// `true` until a value has been delivered.
    pub(crate) fn is_pending(&self) -> bool {
        self.slot
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn delivers_exactly_once_across_threads() {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&calls);
        let completion = Completion::new(move |_: u32| {
            counter.fetch_add(1, Ordering::SeqCst);
        });
        let handles: Vec<_> = (0..16)
            .map(|i| {
                let c = completion.clone();
                std::thread::spawn(move || c.complete(i))
            })
            .collect();
        let delivered = handles
            .into_iter()
            .map(|h| h.join().unwrap())
            .filter(|d| *d)
            .count();
        assert_eq!(delivered, 1);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert!(!completion.is_pending());
    }
}
