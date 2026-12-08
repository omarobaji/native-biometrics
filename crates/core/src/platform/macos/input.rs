//! Checks on every string before it reaches LocalAuthentication.
//!
//! The TypeScript layer already validates these (reason up to 250 characters,
//! decision 0019; titles up to 64 characters, a non-blank cancel title). This
//! is defence in depth for direct users of the crate: an empty reason makes
//! LocalAuthentication raise `NSInvalidArgumentException`, which aborts the
//! app. Plain Rust, tested on every OS.

use crate::types::{CoreError, Policy};

/// Longest reason, in UTF-8 bytes (250 characters of up to 4 bytes each).
pub(crate) const MAX_REASON_BYTES: usize = 1000;

/// Longest button title, in UTF-8 bytes (64 characters of up to 4 bytes each).
pub(crate) const MAX_TITLE_BYTES: usize = 256;

/// Refuses a request LocalAuthentication must never see.
pub(crate) fn check_request(reason: &str, policy: &Policy) -> Result<(), CoreError> {
    if reason.trim().is_empty() {
        return Err(invalid("empty reason"));
    }
    if reason.len() > MAX_REASON_BYTES {
        return Err(invalid(&format!(
            "reason longer than {MAX_REASON_BYTES} bytes"
        )));
    }
    // An empty fallback title is allowed: it hides the button (spike S1.11).
    if let Some(title) = &policy.fallback_title {
        check_title_length("fallback title", title)?;
    }
    if let Some(title) = &policy.cancel_title {
        if title.trim().is_empty() {
            return Err(invalid("empty cancel title"));
        }
        check_title_length("cancel title", title)?;
    }
    Ok(())
}

fn check_title_length(name: &str, title: &str) -> Result<(), CoreError> {
    if title.len() > MAX_TITLE_BYTES {
        return Err(invalid(&format!(
            "{name} longer than {MAX_TITLE_BYTES} bytes"
        )));
    }
    Ok(())
}

fn invalid(what: &str) -> CoreError {
    CoreError::Internal(what.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policy(fallback: Option<&str>, cancel: Option<&str>) -> Policy {
        Policy {
            fallback_title: fallback.map(str::to_owned),
            cancel_title: cancel.map(str::to_owned),
            ..Policy::default()
        }
    }

    #[test]
    fn accepts_a_normal_request() {
        // A password manager: "unlock your vault", with its own button names.
        let titles = policy(Some("Use vault password"), Some("Not now"));
        assert_eq!(check_request("unlock your vault", &titles), Ok(()));
        assert_eq!(
            check_request("unlock your vault", &Policy::default()),
            Ok(())
        );
    }

    #[test]
    fn refuses_an_empty_or_blank_reason() {
        for reason in ["", "   ", "\n\t"] {
            assert!(
                matches!(check_request(reason, &Policy::default()), Err(CoreError::Internal(ref m)) if m == "empty reason"),
                "{reason:?}"
            );
        }
    }

    #[test]
    fn reason_limit_is_in_bytes() {
        // 250 four-byte characters (the TypeScript maximum) fit exactly.
        let emoji = "🔐".repeat(250);
        assert_eq!(emoji.len(), MAX_REASON_BYTES);
        assert_eq!(check_request(&emoji, &Policy::default()), Ok(()));
        assert!(check_request(&format!("{emoji}x"), &Policy::default()).is_err());
    }

    #[test]
    fn empty_fallback_title_hides_the_button_and_is_allowed() {
        assert_eq!(check_request("unlock", &policy(Some(""), None)), Ok(()));
    }

    #[test]
    fn refuses_a_blank_cancel_title() {
        for title in ["", "  "] {
            assert!(check_request("unlock", &policy(None, Some(title))).is_err());
        }
    }

    #[test]
    fn title_limit_is_in_bytes() {
        // 64 four-byte characters (the TypeScript maximum) fit exactly.
        let title = "🔐".repeat(64);
        assert_eq!(title.len(), MAX_TITLE_BYTES);
        assert_eq!(
            check_request("unlock", &policy(Some(&title), Some(&title))),
            Ok(())
        );
        let long = format!("{title}x");
        assert!(check_request("unlock", &policy(Some(&long), None)).is_err());
        assert!(check_request("unlock", &policy(None, Some(&long))).is_err());
    }
}
