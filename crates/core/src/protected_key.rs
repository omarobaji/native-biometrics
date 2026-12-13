//! Key-bound mode (experimental): a 32-byte key the OS releases only after the
//! user passes its prompt. Platform-independent types and the `KeyStore` trait.

use std::fmt;

use zeroize::Zeroize;

use crate::authenticator::PendingVerification;
use crate::types::{CoreError, HiddenWindowPolicy, WindowHandle};

/// Longest namespace or id, in characters.
pub const MAX_KEY_NAME_PART: usize = 64;

/// The name of one protected key: the app's namespace plus the app's own id.
///
/// Both parts allow only `A-Z a-z 0-9 . _ -`, so the `:` between them cannot
/// appear inside one, and two different pairs never give the same full name.
/// Not `/`: Windows refuses a key name that contains one (`NTE_INVALID_PARAMETER`).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct KeyName(String);

impl KeyName {
    /// Builds a name, or `None` if a part is empty, too long or has another character.
    #[must_use]
    pub fn new(namespace: &str, id: &str) -> Option<Self> {
        let valid = |part: &str| {
            !part.is_empty()
                && part.len() <= MAX_KEY_NAME_PART
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        };
        (valid(namespace) && valid(id))
            .then(|| Self(format!("native-biometrics:v1:{namespace}:{id}")))
    }

    /// The full name, as stored by the OS. Changing this format loses every existing key.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The released key. Wiped from memory when dropped; never printed.
///
/// Best effort, like all wiping: moving it copies its bytes like any Rust
/// value, and the place it moved from is not wiped.
pub struct KeySecret([u8; 32]);

impl KeySecret {
    /// Takes ownership of the key bytes.
    #[must_use]
    pub const fn new(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }

    /// The key bytes.
    #[must_use]
    pub const fn bytes(&self) -> &[u8; 32] {
        &self.0
    }

    /// Fills the key in place, so that it is never copied out of a wiping type.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub(crate) const fn bytes_mut(&mut self) -> &mut [u8; 32] {
        &mut self.0
    }
}

impl Drop for KeySecret {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

impl fmt::Debug for KeySecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("KeySecret(<hidden>)")
    }
}

/// What to do with a protected key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyOperation {
    /// Can this machine hold protected keys? Never prompts.
    Check,
    /// Does the key exist? Never prompts.
    Exists(KeyName),
    /// Create the key. Prompts. Never replaces an existing key.
    Create(KeyName),
    /// Release the key. Prompts.
    Unlock(KeyName),
    /// Delete the key. Never prompts; deleting a missing key succeeds.
    Delete(KeyName),
}

/// A request to a [`KeyStore`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyRequest {
    /// What to do.
    pub operation: KeyOperation,
    /// The app's window, brought forward before a prompt.
    pub owner: Option<WindowHandle>,
    /// Policy for a minimized or hidden window.
    pub if_hidden: HiddenWindowPolicy,
}

/// The OS's answer to a [`KeyRequest`].
#[derive(Debug)]
pub enum KeyAnswer {
    /// `Check`, `Create` and `Delete` succeeded.
    Done,
    /// `Exists`: whether the key is there.
    Exists(bool),
    /// `Unlock` succeeded.
    Unlocked(KeySecret),
    /// Refused, with the reason.
    Refused(KeyRefusal),
}

/// Why a key operation was refused: expected outcomes, not errors.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyRefusal {
    /// No such key (never created, deleted, or lost with a Windows Hello reset).
    NotFound,
    /// `Create`: the key is already there.
    AlreadyExists,
    /// The user canceled the prompt.
    Canceled,
    /// The user asked for a password instead.
    UserPrefersPassword,
    /// The security device is locked after too many wrong attempts.
    Locked,
    /// Windows Hello is not set up for this user.
    NotConfigured,
    /// An earlier prompt is still on screen.
    PromptStillOpen,
}

impl KeyRefusal {
    /// Stable `lower_snake_case` name, as used by the TypeScript layer.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::NotFound => "key_not_found",
            Self::AlreadyExists => "key_already_exists",
            Self::Canceled => "canceled",
            Self::UserPrefersPassword => "user_prefers_password",
            Self::Locked => "locked",
            Self::NotConfigured => "not_configured",
            Self::PromptStillOpen => "prompt_still_open",
        }
    }
}

/// Receives the result of [`KeyStore::run`]. Called exactly once, from any thread.
pub type KeyCallback = Box<dyn FnOnce(Result<KeyAnswer, CoreError>) + Send + 'static>;

/// Holds keys the OS releases only after its prompt. Implementations never
/// block the calling thread and never panic.
pub trait KeyStore: Send + Sync + fmt::Debug {
    /// Starts an operation. The callback receives exactly one result;
    /// [`CoreError::Canceled`] after [`PendingVerification::cancel`].
    fn run(&self, request: KeyRequest, done: KeyCallback) -> PendingVerification;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_keeps_namespace_and_id_apart() {
        let name = KeyName::new("com.example.vault", "main_key-1").unwrap();
        // The stored format is a promise: changing it loses users' keys.
        assert_eq!(
            name.as_str(),
            "native-biometrics:v1:com.example.vault:main_key-1"
        );
        assert_ne!(KeyName::new("a", "b.c"), KeyName::new("a.b", "c"));
    }

    #[test]
    fn unsafe_names_are_refused() {
        let long = "x".repeat(MAX_KEY_NAME_PART + 1);
        for bad in ["", "a/b", "a\\b", "a b", "é", "a\0", "a:b", long.as_str()] {
            assert_eq!(KeyName::new(bad, "id"), None, "{bad:?}");
            assert_eq!(KeyName::new("ns", bad), None, "{bad:?}");
        }
        assert!(KeyName::new("ns", &"x".repeat(MAX_KEY_NAME_PART)).is_some());
    }

    #[test]
    fn the_key_never_appears_in_debug_output() {
        let answer = KeyAnswer::Unlocked(KeySecret::new([0xAB; 32]));
        assert_eq!(format!("{answer:?}"), "Unlocked(KeySecret(<hidden>))");
    }
}
