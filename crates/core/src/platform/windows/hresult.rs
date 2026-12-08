//! Platform-independent HRESULT classification.
//!
//! Kept free of any Windows types so the logic is unit-tested on every OS.
//! HRESULTs are `i32` at the API boundary (see [`crate::OsError::code`]) and
//! shown as unsigned hex.

/// `E_NOTIMPL`.
pub const E_NOTIMPL: i32 = 0x8000_4001_u32.cast_signed();
/// `E_NOINTERFACE`.
pub const E_NOINTERFACE: i32 = 0x8000_4002_u32.cast_signed();
/// `REGDB_E_CLASSNOTREG`.
pub const REGDB_E_CLASSNOTREG: i32 = 0x8004_0154_u32.cast_signed();

/// HRESULTs meaning "this Windows build has no interop API", as opposed to a
/// real failure. Used to decide whether to fall back to an unowned prompt.
#[must_use]
pub const fn interop_unavailable(code: i32) -> bool {
    matches!(code, E_NOINTERFACE | E_NOTIMPL | REGDB_E_CLASSNOTREG)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::OsError;

    #[test]
    fn missing_interface_codes_are_interop_unavailable() {
        for code in [0x8000_4002_u32, 0x8000_4001, 0x8004_0154] {
            assert!(interop_unavailable(code.cast_signed()), "{code:#010X}");
        }
    }

    #[test]
    fn real_failures_are_not_interop_unavailable() {
        // E_ACCESSDENIED, E_FAIL, E_INVALIDARG, S_OK, and neighbours of the
        // matched codes.
        for code in [
            0x8007_0005_u32,
            0x8000_4005,
            0x8007_0057,
            0,
            0x8000_4000,
            0x8000_4003,
            0x8004_0153,
            0x8004_0155,
        ] {
            assert!(!interop_unavailable(code.cast_signed()), "{code:#010X}");
        }
    }

    #[test]
    fn unknown_hresults_keep_their_raw_value_in_the_display_form() {
        let unknown = OsError {
            code: 0x8123_4567_u32.cast_signed(),
            message: "made-up".to_owned(),
            domain: None,
        };
        assert_eq!(unknown.to_string(), "0x81234567: made-up");
        let zero = OsError {
            code: 0,
            message: String::new(),
            domain: None,
        };
        assert_eq!(zero.to_string(), "0x00000000: ");
    }
}
