//! Authenticode signature of the loaded binary (backlog PV2), for `self-check`.
//!
//! Resolves the path of the module this code lives in (the `.node` file), asks
//! `WinVerifyTrust` for a silent, offline verification (no UI, revocation
//! checks off) and reads the leaf certificate's name when the answer is
//! `signed`. Only reports; no API is gated on it, and `verify()` never calls it.
//! The mapping of results is in `trust`.

use std::mem::size_of;
use std::ptr;

use windows::Win32::Foundation::{HANDLE, HMODULE, HWND, INVALID_HANDLE_VALUE};
use windows::Win32::Security::Cryptography::{CERT_NAME_SIMPLE_DISPLAY_TYPE, CertGetNameStringW};
use windows::Win32::Security::WinTrust::{
    WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_PROVIDER_FLAGS,
    WINTRUST_FILE_INFO, WTD_CHOICE_FILE, WTD_REVOCATION_CHECK_NONE, WTD_REVOKE_NONE,
    WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY, WTD_UI_NONE, WTHelperGetProvCertFromChain,
    WTHelperGetProvSignerFromChain, WTHelperProvDataFromStateData, WinVerifyTrust,
};
use windows::Win32::System::LibraryLoader::{
    GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
    GetModuleFileNameW, GetModuleHandleExW,
};
use windows::core::PCWSTR;

use super::trust;
use crate::BinarySignature;

/// Longest path the extended-length form allows, in UTF-16 units.
const PATH_UNITS: usize = 32_768;

/// Signature of the module that contains this function.
pub(super) fn of_loaded_module() -> BinarySignature {
    let Some(path) = module_path() else {
        return unknown(&trust::unchecked_reason(
            "the binary's own path was not available",
        ));
    };
    verify_file(&path)
}

/// `cbStruct` value for a Win32 structure.
fn struct_size<T>() -> u32 {
    u32::try_from(size_of::<T>()).unwrap_or(u32::MAX)
}

fn unknown(reason: &str) -> BinarySignature {
    BinarySignature {
        status: trust::UNKNOWN.to_owned(),
        signer: None,
        reason: Some(reason.to_owned()),
    }
}

/// Path of the module holding this code, as UTF-16 with a terminating NUL.
fn module_path() -> Option<Vec<u16>> {
    let anchor: fn() -> BinarySignature = of_loaded_module;
    let mut module = HMODULE::default();
    // SAFETY: with FROM_ADDRESS the "name" is an address inside the module, which
    // is this function's own code and therefore valid; `module` is a valid out
    // pointer. UNCHANGED_REFCOUNT takes no reference that would need releasing.
    unsafe {
        GetModuleHandleExW(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            PCWSTR((anchor as *const ()).cast::<u16>()),
            &raw mut module,
        )
    }
    .ok()?;
    let mut buffer = vec![0_u16; PATH_UNITS];
    // SAFETY: `module` is the handle just obtained; `buffer` is a valid, writable slice.
    let written = unsafe { GetModuleFileNameW(Some(module), &mut buffer) };
    let length = usize::try_from(written).ok()?;
    // 0 is a failure; a full buffer means the path was truncated.
    if length == 0 || length >= buffer.len() {
        return None;
    }
    let mut path = buffer.get(..length)?.to_vec();
    path.push(0);
    Some(path)
}

fn verify_file(path: &[u16]) -> BinarySignature {
    let mut file = WINTRUST_FILE_INFO {
        cbStruct: struct_size::<WINTRUST_FILE_INFO>(),
        pcwszFilePath: PCWSTR(path.as_ptr()),
        hFile: HANDLE::default(),
        pgKnownSubject: ptr::null_mut(),
    };
    let mut data = WINTRUST_DATA {
        cbStruct: struct_size::<WINTRUST_DATA>(),
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WINTRUST_DATA_PROVIDER_FLAGS(WTD_REVOCATION_CHECK_NONE.0),
        ..WINTRUST_DATA::default()
    };
    data.Anonymous.pFile = &raw mut file;
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // A window handle of INVALID_HANDLE_VALUE tells WinVerifyTrust to show no UI.
    let no_window = HWND(INVALID_HANDLE_VALUE.0);

    // SAFETY: `data` and the `file` it points to outlive the call; `action` is a
    // valid GUID; the structure sizes are set; no UI is requested.
    let result = unsafe { WinVerifyTrust(no_window, &raw mut action, (&raw mut data).cast()) };
    let verdict = trust::classify(result);
    let signer = if verdict.status == trust::SIGNED {
        // SAFETY: the state handle in `data` was just created by the VERIFY call
        // above and is closed only after this read.
        unsafe { signer_name(&data) }
    } else {
        None
    };

    data.dwStateAction = WTD_STATEACTION_CLOSE;
    // SAFETY: releases the state allocated by the VERIFY call, with the same
    // structures; the result of closing carries no information for us.
    let _ = unsafe { WinVerifyTrust(no_window, &raw mut action, (&raw mut data).cast()) };

    BinarySignature {
        status: verdict.status.to_owned(),
        signer,
        reason: verdict.reason,
    }
}

/// Display name of the first signer's leaf certificate.
///
/// # Safety
/// `data.hWVTStateData` must be a state handle returned by a successful
/// `WTD_STATEACTION_VERIFY` call that has not been closed.
unsafe fn signer_name(data: &WINTRUST_DATA) -> Option<String> {
    // SAFETY: the caller guarantees a live state handle; every returned pointer
    // is checked for null before it is read.
    unsafe {
        let provider = WTHelperProvDataFromStateData(data.hWVTStateData);
        if provider.is_null() {
            return None;
        }
        let signer = WTHelperGetProvSignerFromChain(provider, 0, false, 0);
        if signer.is_null() {
            return None;
        }
        let cert = WTHelperGetProvCertFromChain(signer, 0);
        if cert.is_null() {
            return None;
        }
        let context = (*cert).pCert;
        if context.is_null() {
            return None;
        }
        let units = CertGetNameStringW(context, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, None, None);
        let capacity = usize::try_from(units).ok().filter(|&n| n > 1)?;
        let mut buffer = vec![0_u16; capacity];
        let written = CertGetNameStringW(
            context,
            CERT_NAME_SIMPLE_DISPLAY_TYPE,
            0,
            None,
            Some(&mut buffer),
        );
        let length = usize::try_from(written).ok()?.checked_sub(1)?;
        Some(String::from_utf16_lossy(buffer.get(..length)?))
    }
}
