//! The `Authenticator` trait and the handle for a pending verification.

use crate::types::{AvailabilityReport, CoreError, Policy, Verification, VerifyRequest};

/// Receives the result of [`Authenticator::availability`]. Called exactly once.
pub type AvailabilityCallback =
    Box<dyn FnOnce(Result<AvailabilityReport, CoreError>) + Send + 'static>;

/// Receives the result of [`Authenticator::verify`]. Called exactly once, from any thread.
pub type VerifyCallback = Box<dyn FnOnce(Result<Verification, CoreError>) + Send + 'static>;

/// Asks the OS whether the device owner is present. Implementations never block
/// the calling thread and never panic; every outcome reaches the callback.
pub trait Authenticator: Send + Sync + std::fmt::Debug {
    /// Checks whether a prompt can be shown right now with `policy`.
    fn availability(&self, policy: &Policy, done: AvailabilityCallback);

    /// Starts a verification. The callback receives exactly one result: the OS
    /// answer, an error, or [`CoreError::Canceled`] after [`PendingVerification::cancel`].
    fn verify(&self, request: VerifyRequest, done: VerifyCallback) -> PendingVerification;
}

/// A verification that may still be running.
pub struct PendingVerification {
    cancel: Box<dyn Fn() -> bool + Send + Sync + 'static>,
}

impl std::fmt::Debug for PendingVerification {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PendingVerification")
            .finish_non_exhaustive()
    }
}

impl PendingVerification {
    /// Wraps a cancel function. It must be safe to call any number of times.
    pub fn new(cancel: impl Fn() -> bool + Send + Sync + 'static) -> Self {
        Self {
            cancel: Box::new(cancel),
        }
    }

    /// A verification that already finished; cancel does nothing.
    #[must_use]
    pub fn finished() -> Self {
        Self::new(|| false)
    }

    /// Asks the OS to dismiss the prompt. Returns `true` if the verification was
    /// still pending (the callback then receives [`CoreError::Canceled`]), `false`
    /// if it had already finished. Safe to call more than once and from any thread.
    #[must_use = "the return value says whether anything was canceled"]
    pub fn cancel(&self) -> bool {
        (self.cancel)()
    }
}
