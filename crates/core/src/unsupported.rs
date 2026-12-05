//! Authenticator for platforms without an implementation (Linux in v1).

use crate::authenticator::{
    Authenticator, AvailabilityCallback, PendingVerification, VerifyCallback,
};
use crate::types::{Availability, CoreError, VerifyRequest};

/// Answers `Unsupported` to everything, without touching the OS.
#[derive(Debug, Default, Clone, Copy)]
pub struct UnsupportedAuthenticator;

impl Authenticator for UnsupportedAuthenticator {
    fn availability(&self, done: AvailabilityCallback) {
        done(Ok(Availability::Unsupported));
    }

    fn verify(&self, _request: VerifyRequest, done: VerifyCallback) -> PendingVerification {
        done(Err(CoreError::Unsupported));
        PendingVerification::finished()
    }
}
