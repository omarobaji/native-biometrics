//! Platform-independent classification of the package-identity probe.
//!
//! Windows tells a process whether it runs with package identity (MSIX or a
//! sparse package) through `GetCurrentPackageFamilyName`. The call is made
//! twice: once with no buffer to learn the length, once to read the name. The
//! decisions on the status codes live here, free of Windows types, so Linux CI
//! tests them. Codes: <https://learn.microsoft.com/windows/win32/api/appmodel/nf-appmodel-getcurrentpackagefamilyname>.

/// `ERROR_INSUFFICIENT_BUFFER`: the length query succeeded, a name exists.
pub const ERROR_INSUFFICIENT_BUFFER: u32 = 122;
/// `APPMODEL_ERROR_NO_PACKAGE`: the process has no package identity.
pub const APPMODEL_ERROR_NO_PACKAGE: u32 = 15700;

/// What the length query (first call) said.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LengthQuery {
    /// No package identity.
    Unpackaged,
    /// A family name exists; this many UTF-16 units (terminator included) hold it.
    Buffer(usize),
    /// Any other status; the raw code is reported.
    Failed(u32),
}

/// Classifies the status and length returned by the first call (no buffer).
#[must_use]
pub fn classify_length_query(status: u32, length: u32) -> LengthQuery {
    match status {
        APPMODEL_ERROR_NO_PACKAGE => LengthQuery::Unpackaged,
        ERROR_INSUFFICIENT_BUFFER if length > 0 => {
            LengthQuery::Buffer(usize::try_from(length).unwrap_or(0))
        }
        other => LengthQuery::Failed(other),
    }
}

/// The text `self-check` shows when the process is unpackaged.
pub const UNPACKAGED: &str = "unpackaged";
/// The text `self-check` shows on an OS without package identity.
pub const NOT_APPLICABLE: &str = "not applicable";

/// `packaged (<family name>)`.
#[must_use]
pub fn packaged_label(family_name: &str) -> String {
    format!("packaged ({family_name})")
}

/// `unknown (error <code>)` for a status the probe could not interpret.
#[must_use]
pub fn unknown_label(status: u32) -> String {
    format!("unknown (error {status:#010X})")
}

/// Decodes the UTF-16 buffer filled by the second call, up to the first NUL.
#[must_use]
pub fn family_name_from_utf16(buffer: &[u16]) -> String {
    let end = buffer
        .iter()
        .position(|&unit| unit == 0)
        .unwrap_or(buffer.len());
    String::from_utf16_lossy(buffer.get(..end).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_package_means_unpackaged() {
        assert_eq!(classify_length_query(15700, 0), LengthQuery::Unpackaged);
    }

    #[test]
    fn insufficient_buffer_with_a_length_means_a_name_exists() {
        assert_eq!(classify_length_query(122, 36), LengthQuery::Buffer(36));
    }

    #[test]
    fn insufficient_buffer_without_a_length_is_a_failure() {
        assert_eq!(classify_length_query(122, 0), LengthQuery::Failed(122));
    }

    #[test]
    fn other_statuses_pass_through_with_the_raw_code() {
        // ERROR_SUCCESS (impossible with no buffer), ERROR_INVALID_PARAMETER.
        assert_eq!(classify_length_query(0, 0), LengthQuery::Failed(0));
        assert_eq!(classify_length_query(87, 0), LengthQuery::Failed(87));
    }

    #[test]
    fn labels_have_the_documented_shape() {
        assert_eq!(UNPACKAGED, "unpackaged");
        assert_eq!(NOT_APPLICABLE, "not applicable");
        assert_eq!(
            packaged_label("Contoso.App_8wekyb3d8bbwe"),
            "packaged (Contoso.App_8wekyb3d8bbwe)"
        );
        assert_eq!(unknown_label(87), "unknown (error 0x00000057)");
    }

    #[test]
    fn family_name_stops_at_the_terminator() {
        let mut units: Vec<u16> = "Contoso.App_8wekyb3d8bbwe".encode_utf16().collect();
        units.extend([0, 0x41, 0x42]);
        assert_eq!(family_name_from_utf16(&units), "Contoso.App_8wekyb3d8bbwe");
        assert_eq!(family_name_from_utf16(&[]), "");
        let no_terminator: Vec<u16> = "ab".encode_utf16().collect();
        assert_eq!(family_name_from_utf16(&no_terminator), "ab");
    }
}
