//! Maps `KeyCredentialStatus` values. Free of Windows types, so every OS tests it.
//!
//! <https://learn.microsoft.com/uwp/api/windows.security.credentials.keycredentialstatus>

use crate::protected_key::KeyRefusal;
use crate::types::CoreError;

/// `Ok(None)` is success; `Ok(Some(_))` an expected refusal.
pub fn map(status: i32) -> Result<Option<KeyRefusal>, CoreError> {
    match status {
        0 => Ok(None),
        2 => Ok(Some(KeyRefusal::NotFound)),
        3 => Ok(Some(KeyRefusal::Canceled)),
        4 => Ok(Some(KeyRefusal::UserPrefersPassword)),
        5 => Ok(Some(KeyRefusal::AlreadyExists)),
        6 => Ok(Some(KeyRefusal::Locked)),
        // 1 is UnknownError; anything else is newer than this code.
        other => Err(CoreError::Internal(format!(
            "Windows could not complete the key operation (KeyCredentialStatus {other})"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_every_documented_status() {
        assert_eq!(map(0), Ok(None));
        assert_eq!(map(2), Ok(Some(KeyRefusal::NotFound)));
        assert_eq!(map(3), Ok(Some(KeyRefusal::Canceled)));
        assert_eq!(map(4), Ok(Some(KeyRefusal::UserPrefersPassword)));
        assert_eq!(map(5), Ok(Some(KeyRefusal::AlreadyExists)));
        assert_eq!(map(6), Ok(Some(KeyRefusal::Locked)));
    }

    #[test]
    fn an_unknown_status_is_never_success() {
        for status in [1, 7, -1, 99] {
            assert!(
                matches!(map(status), Err(CoreError::Internal(_))),
                "{status}"
            );
        }
    }
}
