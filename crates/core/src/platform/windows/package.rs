//! Package identity of the running process (backlog ID1), for `self-check`.
//!
//! Only reports; no API is gated on it. The status handling is in `identity`.

use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFamilyName;
use windows::core::PWSTR;

use super::identity::{self, LengthQuery};

/// `unpackaged`, `packaged (<family name>)` or `unknown (error <code>)`.
pub(super) fn current() -> String {
    let mut length: u32 = 0;
    // SAFETY: `length` is a valid out pointer; passing no buffer is the
    // documented way to ask for the required length.
    let status = unsafe { GetCurrentPackageFamilyName(&raw mut length, None) };
    match identity::classify_length_query(status.0, length) {
        LengthQuery::Unpackaged => identity::UNPACKAGED.to_owned(),
        LengthQuery::Failed(code) => identity::unknown_label(code),
        LengthQuery::Buffer(units) => {
            let mut buffer = vec![0_u16; units];
            // SAFETY: `buffer` holds `length` UTF-16 units, which is the
            // capacity passed in `length`; both outlive the call.
            let status = unsafe {
                GetCurrentPackageFamilyName(&raw mut length, Some(PWSTR(buffer.as_mut_ptr())))
            };
            if status.0 == 0 {
                identity::packaged_label(&identity::family_name_from_utf16(&buffer))
            } else {
                identity::unknown_label(status.0)
            }
        }
    }
}
