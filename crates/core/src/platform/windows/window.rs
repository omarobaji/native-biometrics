//! Owner-window checks for Windows Hello prompts: visibility and restore
//! (`ifWindowHidden`, decision 0008), foreground state, and detection of a Hello
//! dialog already shown for the window (decision 0018). Safe on any thread.

use std::ffi::c_void;
use std::ptr;

use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    GW_ENABLEDPOPUP, GetClassNameW, GetForegroundWindow, GetWindow, IsIconic, IsWindow,
    IsWindowVisible, SW_RESTORE, SW_SHOW, SetForegroundWindow, ShowWindow,
};

use crate::types::{HiddenWindowPolicy, WindowHandle, WindowProblem};

/// Window class of the Windows Hello dialog (process `CredentialUIBroker`), seen
/// on Windows 11 build 26300 (decision 0018, spike S5). Not a documented
/// contract: if Windows renames it, `owner_has_hello_dialog` finds nothing and
/// `OS_PROMPTS_OPEN` is the only guard.
const HELLO_DIALOG_CLASS: &str = "Credential Dialog Xaml Host";

/// Is this window the one the user is working in right now?
pub(super) fn is_foreground(raw: isize) -> bool {
    // SAFETY: GetForegroundWindow takes no arguments and only reads state.
    let foreground = unsafe { GetForegroundWindow() };
    foreground == to_hwnd(raw)
}

/// Is a Windows Hello dialog owned by this window on screen? Covers dialogs
/// Windows has already reported as done (or that another client started) while
/// they are still visible. Safe on any thread.
pub(super) fn owner_has_hello_dialog(raw: isize) -> bool {
    let hwnd = to_hwnd(raw);
    // SAFETY: GetWindow accepts any handle value and reports invalid ones as an
    // error. With no popup it returns `hwnd` itself.
    let Ok(popup) = (unsafe { GetWindow(hwnd, GW_ENABLEDPOPUP) }) else {
        return false;
    };
    // SAFETY: `popup` came from GetWindow; both calls accept any handle value.
    let (visible, class_len, class) = unsafe {
        let mut class = [0_u16; 64];
        let len = GetClassNameW(popup, &mut class);
        (IsWindowVisible(popup).as_bool(), len, class)
    };
    if popup == hwnd || !visible {
        return false;
    }
    usize::try_from(class_len)
        .ok()
        .and_then(|len| class.get(..len))
        .is_some_and(|name| String::from_utf16_lossy(name) == HELLO_DIALOG_CLASS)
}

pub(super) enum PreparedWindow {
    Owned { restored: bool },
    Unowned,
}

/// Applies `ifWindowHidden` (decision 0008, scenarios W2/W3).
pub(super) fn prepare_owner_window(
    handle: WindowHandle,
    policy: HiddenWindowPolicy,
) -> Result<PreparedWindow, WindowProblem> {
    let hwnd = to_hwnd(handle.raw());
    // SAFETY: these Win32 functions accept any handle value and report invalid ones.
    let (exists, minimized, visible) = unsafe {
        (
            IsWindow(Some(hwnd)).as_bool(),
            IsIconic(hwnd).as_bool(),
            IsWindowVisible(hwnd).as_bool(),
        )
    };
    if !exists {
        return Err(WindowProblem::Destroyed);
    }
    if visible && !minimized {
        return Ok(PreparedWindow::Owned { restored: false });
    }
    match policy {
        HiddenWindowPolicy::Fail => Err(if minimized {
            WindowProblem::Minimized
        } else {
            WindowProblem::Hidden
        }),
        HiddenWindowPolicy::Unowned => Ok(PreparedWindow::Unowned),
        HiddenWindowPolicy::Restore => {
            // SAFETY: valid window handle (checked above). Return values are the
            // previous visibility / whether Windows allowed the focus change; a
            // refused SetForegroundWindow is fine, the dialog is still owned.
            unsafe {
                let _ = ShowWindow(hwnd, if minimized { SW_RESTORE } else { SW_SHOW });
                let _ = SetForegroundWindow(hwnd);
            }
            Ok(PreparedWindow::Owned { restored: true })
        }
    }
}

pub(super) fn to_hwnd(raw: isize) -> HWND {
    // A window handle is an opaque value, not a pointer to memory we own.
    HWND(ptr::without_provenance_mut::<c_void>(raw.cast_unsigned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn destroyed_window_is_reported_before_prompting() {
        // 0x1 is never a valid top-level window handle.
        let handle = WindowHandle::new(1).expect("non-zero");
        assert!(matches!(
            prepare_owner_window(handle, HiddenWindowPolicy::Restore),
            Err(WindowProblem::Destroyed)
        ));
    }

    #[test]
    fn invalid_owner_has_no_hello_dialog() {
        assert!(!owner_has_hello_dialog(1));
    }
}
