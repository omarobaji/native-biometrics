//! Platform-independent types shared by every authenticator.

use std::fmt;

/// Whether this machine can show a consent prompt right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Availability {
    /// A prompt can be shown.
    Available,
    /// No Windows Hello PIN / no enrolled fingerprints for this user.
    NotConfigured,
    /// Disabled by Group Policy, Intune or an MDM profile.
    DisabledByPolicy,
    /// No usable device right now (no sensor, lid closed, Remote Desktop).
    DeviceNotPresent,
    /// The device is held by another prompt.
    DeviceBusy,
    /// This OS or build has no implementation.
    Unsupported,
}

impl Availability {
    /// Stable `lower_snake_case` name, as used by the TypeScript layer.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Available => "available",
            Self::NotConfigured => "not_configured",
            Self::DisabledByPolicy => "disabled_by_policy",
            Self::DeviceNotPresent => "device_not_present",
            Self::DeviceBusy => "device_busy",
            Self::Unsupported => "unsupported_platform",
        }
    }
}

/// The answer the OS gave to a verification request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// Fingerprint, face or PIN accepted.
    Verified,
    /// The user canceled the dialog.
    Canceled,
    /// Too many failed attempts; biometrics locked until the PIN/password is used.
    RetriesExhausted,
    /// Another prompt holds the device.
    DeviceBusy,
    /// Not set up for this user (state changed after the availability check).
    NotConfigured,
    /// Disabled by policy (state changed after the availability check).
    DisabledByPolicy,
    /// No usable device (state changed after the availability check).
    DeviceNotPresent,
    /// Not shown: a Windows Hello dialog from an earlier, timed-out or aborted
    /// verification is still on screen. Windows ignores cancellation, so a new
    /// prompt would stack a second dialog (decision 0018).
    PromptStillOpen,
}

impl Outcome {
    /// Stable `lower_snake_case` name, as used by the TypeScript layer.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Verified => "verified",
            Self::Canceled => "canceled",
            Self::RetriesExhausted => "retries_exhausted",
            Self::DeviceBusy => "device_busy",
            Self::NotConfigured => "not_configured",
            Self::DisabledByPolicy => "disabled_by_policy",
            Self::DeviceNotPresent => "device_not_present",
            Self::PromptStillOpen => "prompt_still_open",
        }
    }
}

/// A raw OS failure, kept intact so nothing is lost (docs/ERRORS.md principle 3).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OsError {
    /// Windows: the HRESULT (as `i32`). macOS: the `LAError` code.
    pub code: i32,
    /// The OS's own message for `code`, possibly empty.
    pub message: String,
}

impl fmt::Display for OsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // HRESULTs are conventionally shown as unsigned hex.
        write!(f, "0x{:08X}: {}", self.code.cast_unsigned(), self.message)
    }
}

/// Why the owner window cannot own a prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowProblem {
    /// The handle is zero or not a window (destroyed, or never valid).
    Destroyed,
    /// The window exists but is minimized, and the policy is `Fail`.
    Minimized,
    /// The window exists but is hidden (not shown yet, tray app), and the policy is `Fail`.
    Hidden,
}

impl WindowProblem {
    /// Stable `lower_snake_case` name, as used by the TypeScript layer.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Destroyed => "destroyed",
            Self::Minimized => "minimized",
            Self::Hidden => "hidden",
        }
    }
}

/// Everything that can go wrong apart from an [`Outcome`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoreError {
    /// The OS call failed; raw code and message attached.
    Os(OsError),
    /// The owner window cannot be used.
    WindowUnavailable(WindowProblem),
    /// No implementation for this platform.
    Unsupported,
    /// The request was canceled by [`crate::PendingVerification::cancel`].
    Canceled,
    /// A bug or broken invariant inside this crate (never expected).
    Internal(String),
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Os(e) => write!(f, "OS error {e}"),
            Self::WindowUnavailable(p) => write!(f, "owner window unavailable: {}", p.as_str()),
            Self::Unsupported => f.write_str("unsupported platform"),
            Self::Canceled => f.write_str("canceled by the caller"),
            Self::Internal(m) => write!(f, "internal error: {m}"),
        }
    }
}

impl std::error::Error for CoreError {}

/// A native window handle (`HWND` on Windows), as an integer.
///
/// Window handles are system-wide on Windows, so a handle from another process
/// (for example Electron's main process, when the prompt runs in a helper) is valid.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowHandle(isize);

impl WindowHandle {
    /// Wraps a raw handle. Returns `None` for zero, which is never a window.
    #[must_use]
    pub const fn new(raw: isize) -> Option<Self> {
        if raw == 0 { None } else { Some(Self(raw)) }
    }

    /// The raw handle value.
    #[must_use]
    pub const fn raw(self) -> isize {
        self.0
    }
}

/// What to do when the owner window is minimized or hidden.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum HiddenWindowPolicy {
    /// Restore (minimized) or show (hidden) the window, then prompt owned. The default.
    #[default]
    Restore,
    /// Fail with [`CoreError::WindowUnavailable`].
    Fail,
    /// Prompt without an owner window.
    Unowned,
}

/// A verification request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifyRequest {
    /// Window that owns the dialog. `None` prompts unowned (the caller should log a warning).
    pub owner: Option<WindowHandle>,
    /// Text shown in the OS dialog. Validated (non-empty) by the caller.
    pub message: String,
    /// Policy for a minimized or hidden owner window.
    pub if_hidden: HiddenWindowPolicy,
}

/// A completed verification.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Verification {
    /// The OS's answer.
    pub outcome: Outcome,
    /// `true` if the dialog was owned by `request.owner`.
    pub owned: bool,
    /// `true` if the owner window was restored or shown before prompting.
    pub window_restored: bool,
    /// `true` if the owner window was not the foreground window when the prompt
    /// started: Windows keeps a background app from taking the foreground, so the
    /// owned dialog opens behind the active window (DEVICE-TESTING E3).
    pub owner_in_background: bool,
}
