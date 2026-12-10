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
        use std::sync::mpsc;
        use std::time::Duration;

        /// Value the "cancel" party delivers; `Complete` values stay below it, so
        /// a delivered value says which party won.
        const CANCELED: u32 = u32::MAX;

        /// One step a racing party can take against a completion.
        #[derive(Debug, Clone, Copy)]
        enum Step {
            /// The OS finished with this value (always below `CANCELED`).
            Complete(u32),
            /// The caller canceled: delivers `CANCELED` if nothing was delivered yet.
            Cancel,
            /// This party drops its handle now and takes no further steps.
            Drop,
        }

        fn step() -> impl Strategy<Value = Step> {
            prop_oneof![
                (0..CANCELED).prop_map(Step::Complete),
                Just(Step::Cancel),
                Just(Step::Drop),
            ]
        }

        proptest! {
            #![proptest_config(ProptestConfig::with_cases(if cfg!(miri) { 16 } else { 1024 }))]

            /// Whatever the interleaving of complete / cancel / early-drop across
            /// handles and threads: the callback runs at most once, exactly once
            /// if some party tries to deliver, with the value of the one party
            /// that was told it delivered, and every thread finishes (no deadlock).
            /// This models the primitive only; real cancel and shutdown are tested
            /// at the authenticator level in `mock.rs`.
            #[test]
            fn callback_runs_at_most_once_under_random_interleavings(
                plan in proptest::collection::vec(proptest::collection::vec(step(), 0..6), 1..6),
            ) {
                let seen = Arc::new(Mutex::new(Vec::<u32>::new()));
                let sink = Arc::clone(&seen);
                let completion = Completion::new(move |v: u32| {
                    sink.lock().unwrap_or_else(PoisonError::into_inner).push(v);
                });
                // A party reaches its first Complete/Cancel unless it drops before it.
                let any_delivery = plan.iter().any(|steps| {
                    steps
                        .iter()
                        .take_while(|s| !matches!(s, Step::Drop))
                        .any(|s| matches!(s, Step::Complete(_) | Step::Cancel))
                });

                let (tx, rx) = mpsc::channel();
                let parties = plan.len();
                for steps in plan {
                    let handle = completion.clone();
                    let tx = tx.clone();
                    std::thread::spawn(move || {
                        let mut won: Vec<u32> = Vec::new();
                        for s in steps {
                            let (value, delivered) = match s {
                                Step::Complete(v) => (v, handle.complete(v)),
                                Step::Cancel => (CANCELED, handle.complete(CANCELED)),
                                Step::Drop => break,
                            };
                            if delivered {
                                won.push(value);
                            }
                        }
                        drop(handle);
                        // The receiver may be gone if the test already failed.
                        let _ = tx.send(won);
                    });
                }
                drop(tx);

                let mut winners: Vec<u32> = Vec::new();
                for _ in 0..parties {
                    // A deadlock shows up as a timeout instead of a hung test run.
                    let won = rx.recv_timeout(Duration::from_secs(10));
                    prop_assert!(won.is_ok(), "a party did not finish (deadlock?)");
                    winners.extend(won.unwrap_or_default());
                }

                let seen = seen.lock().unwrap_or_else(PoisonError::into_inner);
                prop_assert!(seen.len() <= 1, "callback ran {} times", seen.len());
                prop_assert_eq!(seen.len() == 1, any_delivery);
                prop_assert_eq!(&winners, &*seen, "the delivered value is the winner's");
                prop_assert_eq!(completion.is_pending(), !any_delivery);
            }

            /// A completion that is never delivered never runs its callback,
            /// however many handles are dropped.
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
