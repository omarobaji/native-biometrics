//! Authenticator for platforms without an implementation (Linux in v1).

use crate::authenticator::{
    Authenticator, AvailabilityCallback, PendingVerification, VerifyCallback,
};
use crate::protected_key::{KeyCallback, KeyRequest, KeyStore};
use crate::types::{Availability, AvailabilityReport, CoreError, Policy, VerifyRequest};

/// Answers `Unsupported` to everything, without touching the OS.
#[derive(Debug, Default, Clone, Copy)]
pub struct UnsupportedAuthenticator;

impl Authenticator for UnsupportedAuthenticator {
    fn availability(&self, _policy: &Policy, done: AvailabilityCallback) {
        done(Ok(AvailabilityReport::basic(Availability::Unsupported)));
    }

    fn verify(&self, _request: VerifyRequest, done: VerifyCallback) -> PendingVerification {
        done(Err(CoreError::Unsupported));
        PendingVerification::finished()
    }
}

impl KeyStore for UnsupportedAuthenticator {
    fn run(&self, _request: KeyRequest, done: KeyCallback) -> PendingVerification {
        done(Err(CoreError::Unsupported));
        PendingVerification::finished()
    }
}
