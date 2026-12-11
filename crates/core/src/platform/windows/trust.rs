//! Platform-independent mapping of `WinVerifyTrust` results (backlog PV2).
//!
//! `WinVerifyTrust` returns `0` when the signature and chain verify, and an
//! HRESULT-style code otherwise. The decision on what each code means for
//! `self-check` lives here, free of Windows types, so Linux CI tests it.
//! Codes: <https://learn.microsoft.com/windows/win32/api/wintrust/nf-wintrust-winverifytrust>.

/// `signed`: Windows verified the signature and the chain.
pub const SIGNED: &str = "signed";
/// `unsigned`: the file carries no signature.
pub const UNSIGNED: &str = "unsigned";
/// `invalid`: a signature is present but fails verification.
pub const INVALID: &str = "invalid";
/// `unknown`: the check could not be completed.
pub const UNKNOWN: &str = "unknown";

/// `TRUST_E_NOSIGNATURE`: the file has no signature.
const TRUST_E_NOSIGNATURE: u32 = 0x800B_0100;
/// Codes that mean a signature exists but is not acceptable.
const SIGNATURE_PRESENT_BUT_FAILING: [u32; 8] = [
    0x800B_0004, // TRUST_E_SUBJECT_NOT_TRUSTED
    0x800B_0101, // CERT_E_EXPIRED
    0x800B_0109, // CERT_E_UNTRUSTEDROOT
    0x800B_010A, // CERT_E_CHAINING
    0x800B_0111, // TRUST_E_EXPLICIT_DISTRUST
    0x8009_2026, // CRYPT_E_SECURITY_SETTINGS
    0x8009_6010, // TRUST_E_BAD_DIGEST
    0x800B_010C, // CERT_E_REVOKED
];

/// What `WinVerifyTrust` said, as `self-check` reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verdict {
    /// One of [`SIGNED`], [`UNSIGNED`], [`INVALID`], [`UNKNOWN`].
    pub status: &'static str,
    /// Explanation for [`INVALID`] and [`UNKNOWN`].
    pub reason: Option<String>,
}

/// Maps the value returned by `WinVerifyTrust` to a verdict.
#[must_use]
pub fn classify(result: i32) -> Verdict {
    // The API returns a signed `LONG`; the documented codes are written as
    // unsigned hex, so compare the same bits.
    let code = result.cast_unsigned();
    let raw = format!("WinVerifyTrust returned {code:#010X}");
    if code == 0 {
        Verdict {
            status: SIGNED,
            reason: None,
        }
    } else if code == TRUST_E_NOSIGNATURE {
        Verdict {
            status: UNSIGNED,
            reason: None,
        }
    } else if SIGNATURE_PRESENT_BUT_FAILING.contains(&code) {
        Verdict {
            status: INVALID,
            reason: Some(raw),
        }
    } else {
        Verdict {
            status: UNKNOWN,
            reason: Some(raw),
        }
    }
}

/// Reason text for an `unknown` status that did not come from `WinVerifyTrust`.
#[must_use]
pub fn unchecked_reason(what: &str) -> String {
    format!("could not check the signature: {what}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(code: u32) -> &'static str {
        classify(code.cast_signed()).status
    }

    #[test]
    fn zero_is_signed_without_a_reason() {
        let v = classify(0);
        assert_eq!(v.status, SIGNED);
        assert_eq!(v.reason, None);
    }

    #[test]
    fn no_signature_is_unsigned_without_a_reason() {
        let v = classify(0x800B_0100_u32.cast_signed());
        assert_eq!(v.status, UNSIGNED);
        assert_eq!(v.reason, None);
    }

    #[test]
    fn every_present_but_failing_code_is_invalid_with_the_raw_code() {
        for code in SIGNATURE_PRESENT_BUT_FAILING {
            let v = classify(code.cast_signed());
            assert_eq!(v.status, INVALID, "{code:#X}");
            assert_eq!(
                v.reason,
                Some(format!("WinVerifyTrust returned {code:#010X}"))
            );
        }
    }

    #[test]
    fn untrusted_root_and_tampered_file_are_invalid() {
        assert_eq!(status(0x800B_0109), INVALID);
        assert_eq!(status(0x8009_6010), INVALID);
    }

    #[test]
    fn anything_else_is_unknown_and_keeps_the_raw_code() {
        // ERROR_FILE_NOT_FOUND as HRESULT, TRUST_E_PROVIDER_UNKNOWN, a negative code.
        for code in [0x8007_0002_u32, 0x800B_0001, 0xFFFF_FFFF, 5] {
            let v = classify(code.cast_signed());
            assert_eq!(v.status, UNKNOWN, "{code:#X}");
            assert_eq!(
                v.reason,
                Some(format!("WinVerifyTrust returned {code:#010X}"))
            );
        }
    }

    #[test]
    fn unchecked_reason_has_the_documented_shape() {
        assert_eq!(
            unchecked_reason("module path unavailable"),
            "could not check the signature: module path unavailable"
        );
    }
}
