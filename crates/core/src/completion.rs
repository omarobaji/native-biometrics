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

    mod properties {
        use super::*;
        use proptest::prelude::*;

        /// One step a racing party can take against a completion.
        #[derive(Debug, Clone, Copy)]
        enum Step {
            /// The OS finished.
            Complete(u32),
            /// The caller canceled (also delivers a terminal value).
            Cancel,
            /// A handle was dropped without delivering.
            Drop,
        }

        fn step() -> impl Strategy<Value = Step> {
            prop_oneof![
                any::<u32>().prop_map(Step::Complete),
                Just(Step::Cancel),
                Just(Step::Drop),
            ]
        }

        proptest! {
            #![proptest_config(ProptestConfig::with_cases(1024))]

            /// Whatever the interleaving of complete / cancel / drop across
            /// handles and threads, the callback runs at most once, with the
            /// value of the first delivery, and exactly once if any party delivers.
            #[test]
            fn callback_runs_at_most_once_under_random_interleavings(
                plan in proptest::collection::vec(proptest::collection::vec(step(), 0..6), 1..6),
            ) {
                let seen = Arc::new(Mutex::new(Vec::<u32>::new()));
                let sink = Arc::clone(&seen);
                let completion = Completion::new(move |v: u32| {
                    sink.lock().unwrap_or_else(PoisonError::into_inner).push(v);
                });
                let any_delivery = plan
                    .iter()
                    .flatten()
                    .any(|s| matches!(s, Step::Complete(_) | Step::Cancel));

                let handles: Vec<_> = plan
                    .into_iter()
                    .map(|steps| {
                        let handle = completion.clone();
                        std::thread::spawn(move || {
                            let mut delivered = 0_usize;
                            for s in steps {
                                match s {
                                    Step::Complete(v) => delivered += usize::from(handle.complete(v)),
                                    Step::Cancel => delivered += usize::from(handle.complete(u32::MAX)),
                                    Step::Drop => {}
                                }
                            }
                            drop(handle);
                            delivered
                        })
                    })
                    .collect();
                let delivered: usize = handles.into_iter().map(|h| h.join().unwrap_or(0)).sum();

                let seen = seen.lock().unwrap_or_else(PoisonError::into_inner);
                prop_assert!(seen.len() <= 1, "callback ran {} times", seen.len());
                prop_assert_eq!(seen.len(), delivered);
                prop_assert_eq!(seen.len() == 1, any_delivery);
                prop_assert_eq!(completion.is_pending(), !any_delivery);
            }

            /// A completion that is never delivered never runs its callback,
            /// and dropping the last handle does not deadlock.
            #[test]
            fn dropped_without_delivery_never_calls_back(handles in 1_usize..8) {
                let calls = Arc::new(AtomicUsize::new(0));
                let counter = Arc::clone(&calls);
                let completion = Completion::new(move |_: u32| {
                    counter.fetch_add(1, Ordering::SeqCst);
                });
                let clones: Vec<_> = (0..handles).map(|_| completion.clone()).collect();
                drop(clones);
                prop_assert!(completion.is_pending());
                drop(completion);
                prop_assert_eq!(calls.load(Ordering::SeqCst), 0);
            }
        }
    }
}
