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
    /// Windows: the HRESULT (as `i32`). macOS: the `NSError` code (an `LAError` code
    /// in the `com.apple.LocalAuthentication` domain).
    pub code: i32,
    /// The OS's own message for `code`, possibly empty.
    pub message: String,
    /// The error domain where the OS has one (macOS `NSError` domain); `None` for
    /// Windows HRESULTs.
    pub domain: Option<String>,
}

impl fmt::Display for OsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.domain {
            // NSError codes are small signed numbers, shown in decimal with their domain.
            Some(domain) => write!(f, "{domain} {}: {}", self.code, self.message),
            // HRESULTs are conventionally shown as unsigned hex.
            None => write!(f, "0x{:08X}: {}", self.code.cast_unsigned(), self.message),
        }
    }
}

/// How the user may prove they are present (decision 0022, D-M1).
///
/// Platforms ignore what they cannot honour and say so in
/// [`AvailabilityReport::biometrics_only_supported`]; the TypeScript layer decides
/// what to do about it (`onUnsupportedOption`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Policy {
    /// `true` (default): the device password or PIN is accepted as well as
    /// biometrics. `false`: biometrics only (macOS
    /// `deviceOwnerAuthenticationWithBiometrics`; Windows Hello cannot do this).
    pub allow_device_password: bool,
    /// macOS: title of the password button in biometrics-only mode; `Some("")` hides it.
    pub fallback_title: Option<String>,
    /// macOS: title of the cancel button.
    pub cancel_title: Option<String>,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            allow_device_password: true,
            fallback_title: None,
            cancel_title: None,
        }
    }
}

/// Which biometric method the OS would use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BiometryKind {
    /// No biometric method is usable right now (the password may still be).
    None,
    /// Touch ID (macOS).
    TouchId,
    /// Windows Hello (fingerprint, face or PIN; Windows does not say which).
    WindowsHello,
}

impl BiometryKind {
    /// Stable `lower_snake_case` name, as used by the TypeScript layer.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::TouchId => "touch_id",
            Self::WindowsHello => "windows_hello",
        }
    }
}

/// A more precise cause for `not_configured` or `device_not_present`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubReason {
    /// A sensor is present but no fingerprint is enrolled.
    NoFingerprints,
    /// The account has no device password.
    NoPassword,
    /// A desktop Mac has no Touch ID keyboard paired.
    KeyboardNotPaired,
    /// The Touch ID keyboard is off or disconnected.
    KeyboardDisconnected,
    /// No user interface is possible (SSH session, launch agent, no GUI session).
    NoUi,
}

impl SubReason {
    /// Stable `lower_snake_case` name, as used by the TypeScript layer.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::NoFingerprints => "no_fingerprints",
            Self::NoPassword => "no_password",
            Self::KeyboardNotPaired => "keyboard_not_paired",
            Self::KeyboardDisconnected => "keyboard_disconnected",
            Self::NoUi => "no_ui",
        }
    }
}

/// The full answer to an availability check.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AvailabilityReport {
    /// Whether a prompt can be shown with the requested [`Policy`].
    pub availability: Availability,
    /// The biometric method the OS would offer.
    pub biometry: BiometryKind,
    /// `false` where the OS cannot restrict a prompt to biometrics (Windows Hello
    /// always offers the PIN), so `allow_device_password: false` is not honoured.
    pub biometrics_only_supported: bool,
    /// A more precise cause when not available.
    pub sub_reason: Option<SubReason>,
    /// Biometrics are locked out (too many failures); only the device password unlocks them.
    pub locked_out: bool,
}

impl AvailabilityReport {
    /// A report that carries only `availability` (no biometry, no details).
    #[must_use]
    pub const fn basic(availability: Availability) -> Self {
        Self {
            availability,
            biometry: BiometryKind::None,
            biometrics_only_supported: false,
            sub_reason: None,
            locked_out: false,
        }
    }
}

/// Details that come with an [`Outcome`] on some platforms. All empty on Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct OutcomeDetails {
    /// A more precise cause for `not_configured` / `device_not_present`.
    pub sub_reason: Option<SubReason>,
    /// `canceled` because the user chose the password button in biometrics-only mode.
    pub user_fallback: bool,
    /// `canceled` by the system, not by the user. A screen lock does not cancel (the dialog stays open).
    pub canceled_by_system: bool,
    /// For `retries_exhausted`: whether biometrics are now locked out until the
    /// password is used. `None` where the OS does not say.
    pub locked_out: Option<bool>,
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
    /// How the user may prove presence.
    pub policy: Policy,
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
    /// Platform details for the outcome (empty on Windows).
    pub details: OutcomeDetails,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_policy_allows_the_device_password() {
        // Decision 0022, D-M1: the built-in default; the app may change and lock it.
        let policy = Policy::default();
        assert!(policy.allow_device_password);
        assert_eq!(policy.fallback_title, None);
        assert_eq!(policy.cancel_title, None);
    }

    #[test]
    fn os_error_display_uses_hex_for_hresults_and_the_domain_otherwise() {
        let hresult = OsError {
            code: 0x8007_0005_u32.cast_signed(),
            message: "Access is denied.".into(),
            domain: None,
        };
        assert_eq!(hresult.to_string(), "0x80070005: Access is denied.");
        let la = OsError {
            code: -2,
            message: "Authentication canceled.".into(),
            domain: Some("com.apple.LocalAuthentication".into()),
        };
        assert_eq!(
            la.to_string(),
            "com.apple.LocalAuthentication -2: Authentication canceled."
        );
    }

    #[test]
    fn names_match_the_typescript_layer() {
        assert_eq!(BiometryKind::TouchId.as_str(), "touch_id");
        assert_eq!(BiometryKind::WindowsHello.as_str(), "windows_hello");
        assert_eq!(BiometryKind::None.as_str(), "none");
        let reasons = [
            (SubReason::NoFingerprints, "no_fingerprints"),
            (SubReason::NoPassword, "no_password"),
            (SubReason::KeyboardNotPaired, "keyboard_not_paired"),
            (SubReason::KeyboardDisconnected, "keyboard_disconnected"),
            (SubReason::NoUi, "no_ui"),
        ];
        for (reason, name) in reasons {
            assert_eq!(reason.as_str(), name);
        }
    }

    #[test]
    fn a_basic_report_carries_only_the_availability() {
        let report = AvailabilityReport::basic(Availability::DeviceBusy);
        assert_eq!(report.availability, Availability::DeviceBusy);
        assert_eq!(report.biometry, BiometryKind::None);
        assert!(!report.biometrics_only_supported);
        assert_eq!(report.sub_reason, None);
        assert!(!report.locked_out);
        assert_eq!(OutcomeDetails::default().locked_out, None);
    }
}
