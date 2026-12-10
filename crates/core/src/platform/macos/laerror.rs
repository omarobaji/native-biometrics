//! Platform-independent `LAError` classification.
//!
//! LocalAuthentication answers a failed `evaluatePolicy` or `canEvaluatePolicy`
//! with an `NSError`. This module turns its domain and code into the package's
//! outcomes, so the table is unit-tested on every OS. The table is the one in
//! `docs/plans/MACOS.md` §Error contract; the codes come from Apple's `LAError`
//! documentation, and spike S1 confirmed −1, −2, −3, −8 and −9 on macOS 27
//! (`docs/device-testing/macos.md`).
//!
//! [`verify_answer`] and [`availability_report`] build the answers from it;
//! the authenticator (`local_authentication.rs`) only makes the Objective-C
//! calls.
//!
//! Only the domain and the code decide. The description is shown to nobody:
//! macOS gives −2 and −9 the same text ("Authentication canceled.") and calls
//! the fallback button (−3) "Authentication failure." (S1.5, S1.7, S1.14).

use crate::types::{
    Availability, AvailabilityReport, BiometryKind, CoreError, OsError, Outcome, OutcomeDetails,
    SubReason, Verification,
};

/// The `NSError` domain of every `LAError`.
pub(crate) const LA_DOMAIN: &str = "com.apple.LocalAuthentication";

/// `LAError` codes (`NSInteger`, so `i64` on every Mac the package supports).
pub(crate) mod code {
    /// The user gave wrong credentials until the dialog gave up.
    pub(crate) const AUTHENTICATION_FAILED: i64 = -1;
    /// The user clicked Cancel or pressed Esc.
    pub(crate) const USER_CANCEL: i64 = -2;
    /// The user clicked the fallback button ("Use Password…").
    pub(crate) const USER_FALLBACK: i64 = -3;
    /// The system ended the prompt. A screen lock does not: the dialog stays open (S7.1).
    pub(crate) const SYSTEM_CANCEL: i64 = -4;
    /// The account has no login password.
    pub(crate) const PASSCODE_NOT_SET: i64 = -5;
    /// No usable sensor (none, lid closed, virtual machine).
    pub(crate) const BIOMETRY_NOT_AVAILABLE: i64 = -6;
    /// A sensor is present but no fingerprint is enrolled.
    pub(crate) const BIOMETRY_NOT_ENROLLED: i64 = -7;
    /// Touch ID is locked after too many failures, until the password is used.
    pub(crate) const BIOMETRY_LOCKOUT: i64 = -8;
    /// The app ended the prompt with `invalidate()`.
    pub(crate) const APP_CANCEL: i64 = -9;
    /// The context was already invalidated.
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "named for the table; classified as unknown")
    )]
    pub(crate) const INVALID_CONTEXT: i64 = -10;
    /// A companion-device policy found no Apple Watch nearby.
    pub(crate) const COMPANION_NOT_AVAILABLE: i64 = -11;
    /// A desktop Mac has no Touch ID keyboard paired.
    pub(crate) const BIOMETRY_NOT_PAIRED: i64 = -12;
    /// The paired Touch ID keyboard is off or disconnected.
    pub(crate) const BIOMETRY_DISCONNECTED: i64 = -13;
    /// Invalid dimensions were passed to the system UI.
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "named for the table; classified as unknown")
    )]
    pub(crate) const INVALID_DIMENSIONS: i64 = -14;
    /// No user interface is possible (SSH session, launch agent).
    pub(crate) const NOT_INTERACTIVE: i64 = -1004;
}

/// What a LocalAuthentication error means for the package.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Classified {
    /// A verification answer the app receives as a result.
    Outcome(Outcome, OutcomeDetails),
    /// The availability check failed for a known reason.
    Unavailable {
        /// The reason. For lockout this is `DeviceNotPresent` (Touch ID can't
        /// be used right now); the TypeScript layer reads `locked_out` first
        /// and answers `retries_exhausted`.
        availability: Availability,
        /// A more precise cause.
        sub_reason: Option<SubReason>,
        /// Touch ID is locked until the Mac password is used.
        locked_out: bool,
    },
    /// `appCancel`: the prompt ended because we called `invalidate()` after a
    /// timeout, an abort or a quit. The TypeScript layer has already answered,
    /// so this reply is only logged.
    OurCancel,
    /// Not a known `LAError`: pass it through as an `OsError` with its raw domain
    /// and code (an `unknown` error for the app).
    Unknown,
}

/// Classifies the error from `evaluatePolicy`.
pub(crate) fn classify_verify(domain: &str, code: i64) -> Classified {
    if domain != LA_DOMAIN {
        return Classified::Unknown;
    }
    let outcome = |outcome, details| Classified::Outcome(outcome, details);
    let with_sub_reason = |outcome, sub_reason| {
        Classified::Outcome(
            outcome,
            OutcomeDetails {
                sub_reason: Some(sub_reason),
                ..OutcomeDetails::default()
            },
        )
    };
    let retries_exhausted = |locked_out| {
        Classified::Outcome(
            Outcome::RetriesExhausted,
            OutcomeDetails {
                locked_out: Some(locked_out),
                ..OutcomeDetails::default()
            },
        )
    };
    match code {
        code::USER_CANCEL => outcome(Outcome::Canceled, OutcomeDetails::default()),
        code::USER_FALLBACK => outcome(
            Outcome::Canceled,
            OutcomeDetails {
                user_fallback: true,
                ..OutcomeDetails::default()
            },
        ),
        code::SYSTEM_CANCEL => outcome(
            Outcome::Canceled,
            OutcomeDetails {
                canceled_by_system: true,
                ..OutcomeDetails::default()
            },
        ),
        code::APP_CANCEL => Classified::OurCancel,
        code::AUTHENTICATION_FAILED => retries_exhausted(false),
        code::BIOMETRY_LOCKOUT => retries_exhausted(true),
        code::BIOMETRY_NOT_ENROLLED => {
            with_sub_reason(Outcome::NotConfigured, SubReason::NoFingerprints)
        }
        code::PASSCODE_NOT_SET => with_sub_reason(Outcome::NotConfigured, SubReason::NoPassword),
        code::BIOMETRY_NOT_AVAILABLE | code::COMPANION_NOT_AVAILABLE => {
            outcome(Outcome::DeviceNotPresent, OutcomeDetails::default())
        }
        code::BIOMETRY_NOT_PAIRED => {
            with_sub_reason(Outcome::DeviceNotPresent, SubReason::KeyboardNotPaired)
        }
        code::BIOMETRY_DISCONNECTED => {
            with_sub_reason(Outcome::DeviceNotPresent, SubReason::KeyboardDisconnected)
        }
        code::NOT_INTERACTIVE => with_sub_reason(Outcome::DeviceNotPresent, SubReason::NoUi),
        // invalidContext and invalidDimensions mean a bug in the package, and
        // anything else is a code from a newer macOS: report it raw.
        _ => Classified::Unknown,
    }
}

/// Classifies the error from `canEvaluatePolicy`.
///
/// The check answers only the "can't prompt" codes. Codes that need a prompt
/// (cancel, fallback, failed attempts, our own `invalidate()`) are unexpected
/// here and pass through raw.
pub(crate) fn classify_availability(domain: &str, code: i64) -> Classified {
    if domain != LA_DOMAIN {
        return Classified::Unknown;
    }
    let unavailable = |availability, sub_reason| Classified::Unavailable {
        availability,
        sub_reason,
        locked_out: false,
    };
    match code {
        code::BIOMETRY_LOCKOUT => Classified::Unavailable {
            availability: Availability::DeviceNotPresent,
            sub_reason: None,
            locked_out: true,
        },
        code::BIOMETRY_NOT_ENROLLED => {
            unavailable(Availability::NotConfigured, Some(SubReason::NoFingerprints))
        }
        code::PASSCODE_NOT_SET => {
            unavailable(Availability::NotConfigured, Some(SubReason::NoPassword))
        }
        code::BIOMETRY_NOT_AVAILABLE | code::COMPANION_NOT_AVAILABLE => {
            unavailable(Availability::DeviceNotPresent, None)
        }
        code::BIOMETRY_NOT_PAIRED => unavailable(
            Availability::DeviceNotPresent,
            Some(SubReason::KeyboardNotPaired),
        ),
        code::BIOMETRY_DISCONNECTED => unavailable(
            Availability::DeviceNotPresent,
            Some(SubReason::KeyboardDisconnected),
        ),
        code::NOT_INTERACTIVE => unavailable(Availability::DeviceNotPresent, Some(SubReason::NoUi)),
        _ => Classified::Unknown,
    }
}

/// A LocalAuthentication error, copied out of its `NSError`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LaError {
    /// `NSError.domain`.
    pub(crate) domain: String,
    /// `NSError.code`.
    pub(crate) code: i64,
    /// `NSError.localizedDescription`: for `details` and logs only.
    pub(crate) message: String,
}

impl LaError {
    /// An `unknown` error for the app, with the raw domain, code and message.
    /// A code outside `i32` (none known) saturates.
    pub(crate) fn into_core_error(self) -> CoreError {
        let code =
            i32::try_from(self.code).unwrap_or(if self.code < 0 { i32::MIN } else { i32::MAX });
        CoreError::Os(OsError {
            code,
            message: self.message,
            domain: Some(self.domain),
        })
    }
}

/// The caller's result for `evaluatePolicy`'s reply.
pub(crate) fn verify_answer(
    success: bool,
    error: Option<LaError>,
) -> Result<Verification, CoreError> {
    // macOS places the dialog itself: never owned (see local_authentication.rs).
    let answer = |outcome, details| Verification {
        outcome,
        owned: false,
        window_restored: false,
        owner_in_background: false,
        details,
    };
    if success {
        return Ok(answer(Outcome::Verified, OutcomeDetails::default()));
    }
    let Some(error) = error else {
        return Err(CoreError::Internal(
            "Touch ID failed without an error".to_owned(),
        ));
    };
    match classify_verify(&error.domain, error.code) {
        Classified::Outcome(outcome, details) => Ok(answer(outcome, details)),
        Classified::Unavailable {
            availability,
            sub_reason,
            locked_out,
        } => {
            // classify_verify answers outcomes directly today; kept total so a
            // future table change cannot drop an answer.
            let outcome = if locked_out {
                Outcome::RetriesExhausted
            } else if availability == Availability::NotConfigured {
                Outcome::NotConfigured
            } else {
                Outcome::DeviceNotPresent
            };
            Ok(answer(
                outcome,
                OutcomeDetails {
                    sub_reason,
                    locked_out: locked_out.then_some(true),
                    ..OutcomeDetails::default()
                },
            ))
        }
        Classified::OurCancel => Err(CoreError::Canceled),
        Classified::Unknown => Err(error.into_core_error()),
    }
}

/// The availability report from `canEvaluatePolicy` answers.
///
/// - `biometrics`: the biometrics-only policy, always checked (it sets
///   `biometryType`).
/// - `touch_id`: `biometryType` was Touch ID after that check.
/// - `device_owner`: the default policy (Touch ID or the Mac password), checked
///   only when the password is allowed; `None` for a biometrics-only request.
///
/// With the password allowed, the default policy decides: a locked Touch ID
/// or a MacBook closed on an external display still leaves the Mac password,
/// so the app can prompt, and the report says Touch ID is not usable
/// (`biometry: None`, `locked_out`).
pub(crate) fn availability_report(
    biometrics: Result<(), LaError>,
    touch_id: bool,
    device_owner: Option<Result<(), LaError>>,
) -> Result<AvailabilityReport, CoreError> {
    let biometry = if biometrics.is_ok() && touch_id {
        BiometryKind::TouchId
    } else {
        BiometryKind::None
    };
    let biometrics_locked_out = biometrics.as_ref().err().is_some_and(|error| {
        matches!(
            classify_availability(&error.domain, error.code),
            Classified::Unavailable {
                locked_out: true,
                ..
            }
        )
    });
    let report = |availability, sub_reason, locked_out| AvailabilityReport {
        availability,
        biometry,
        biometrics_only_supported: true,
        sub_reason,
        locked_out,
    };
    match device_owner.unwrap_or(biometrics) {
        Ok(()) => Ok(report(Availability::Available, None, biometrics_locked_out)),
        Err(error) => match classify_availability(&error.domain, error.code) {
            Classified::Unavailable {
                availability,
                sub_reason,
                locked_out,
            } => Ok(report(availability, sub_reason, locked_out)),
            Classified::Outcome(..) | Classified::OurCancel | Classified::Unknown => {
                Err(error.into_core_error())
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn verify(code: i64) -> Classified {
        classify_verify(LA_DOMAIN, code)
    }

    fn availability(code: i64) -> Classified {
        classify_availability(LA_DOMAIN, code)
    }

    fn details(f: impl FnOnce(&mut OutcomeDetails)) -> OutcomeDetails {
        let mut details = OutcomeDetails::default();
        f(&mut details);
        details
    }

    fn unavailable(availability: Availability, sub_reason: Option<SubReason>) -> Classified {
        Classified::Unavailable {
            availability,
            sub_reason,
            locked_out: false,
        }
    }

    #[test]
    fn codes_match_apple_values_seen_in_s1() {
        // From the 2026-12-08 results file (S1.5, S1.7, S1.14).
        assert_eq!(code::USER_CANCEL, -2);
        assert_eq!(code::USER_FALLBACK, -3);
        assert_eq!(code::APP_CANCEL, -9);
        // Reported by the owner (S1.8, S1.9).
        assert_eq!(code::AUTHENTICATION_FAILED, -1);
        assert_eq!(code::BIOMETRY_LOCKOUT, -8);
    }

    #[test]
    fn user_cancel_is_canceled() {
        // Cancel button or Esc: the user changed their mind.
        assert_eq!(
            verify(-2),
            Classified::Outcome(Outcome::Canceled, OutcomeDetails::default())
        );
    }

    #[test]
    fn user_fallback_sets_flag() {
        // Biometrics-only prompt, user clicked "Use Password…": the app can
        // offer its own password field instead of treating it as a plain cancel.
        assert_eq!(
            verify(-3),
            Classified::Outcome(Outcome::Canceled, details(|d| d.user_fallback = true))
        );
    }

    #[test]
    fn system_cancel_sets_canceled_by_system() {
        // Screen locked while the dialog was open: not the user's choice, so
        // the app may show the prompt again when the user is back.
        assert_eq!(
            verify(-4),
            Classified::Outcome(Outcome::Canceled, details(|d| d.canceled_by_system = true))
        );
    }

    #[test]
    fn app_cancel_is_our_cancel() {
        // timeoutMs elapsed and we called invalidate(): TS already answered.
        assert_eq!(verify(-9), Classified::OurCancel);
    }

    #[test]
    fn authentication_failed_is_retries_exhausted_not_locked() {
        // Wrong finger until the dialog gave up; Touch ID still works next time.
        assert_eq!(
            verify(-1),
            Classified::Outcome(
                Outcome::RetriesExhausted,
                details(|d| d.locked_out = Some(false))
            )
        );
    }

    #[test]
    fn lockout_is_retries_exhausted_locked() {
        // Too many failures across prompts: only the Mac password unlocks Touch ID.
        assert_eq!(
            verify(-8),
            Classified::Outcome(
                Outcome::RetriesExhausted,
                details(|d| d.locked_out = Some(true))
            )
        );
        assert_eq!(
            availability(-8),
            Classified::Unavailable {
                availability: Availability::DeviceNotPresent,
                sub_reason: None,
                locked_out: true,
            }
        );
    }

    #[test]
    fn not_enrolled_is_not_configured_no_fingerprints() {
        // A new MacBook where the user skipped Touch ID setup.
        assert_eq!(
            verify(-7),
            Classified::Outcome(
                Outcome::NotConfigured,
                details(|d| d.sub_reason = Some(SubReason::NoFingerprints))
            )
        );
        assert_eq!(
            availability(-7),
            unavailable(Availability::NotConfigured, Some(SubReason::NoFingerprints))
        );
    }

    #[test]
    fn passcode_not_set_is_not_configured_no_password() {
        assert_eq!(
            verify(-5),
            Classified::Outcome(
                Outcome::NotConfigured,
                details(|d| d.sub_reason = Some(SubReason::NoPassword))
            )
        );
        assert_eq!(
            availability(-5),
            unavailable(Availability::NotConfigured, Some(SubReason::NoPassword))
        );
    }

    #[test]
    fn not_available_is_device_not_present() {
        // MacBook in clamshell mode on an external display, or a CI Mac.
        assert_eq!(
            verify(-6),
            Classified::Outcome(Outcome::DeviceNotPresent, OutcomeDetails::default())
        );
        assert_eq!(
            availability(-6),
            unavailable(Availability::DeviceNotPresent, None)
        );
    }

    #[test]
    fn not_paired_sub_reason() {
        // Mac mini or Mac Studio with a keyboard that has no Touch ID.
        assert_eq!(
            verify(-12),
            Classified::Outcome(
                Outcome::DeviceNotPresent,
                details(|d| d.sub_reason = Some(SubReason::KeyboardNotPaired))
            )
        );
        assert_eq!(
            availability(-12),
            unavailable(
                Availability::DeviceNotPresent,
                Some(SubReason::KeyboardNotPaired)
            )
        );
    }

    #[test]
    fn disconnected_sub_reason() {
        // The Magic Keyboard with Touch ID is switched off or out of battery.
        assert_eq!(
            verify(-13),
            Classified::Outcome(
                Outcome::DeviceNotPresent,
                details(|d| d.sub_reason = Some(SubReason::KeyboardDisconnected))
            )
        );
        assert_eq!(
            availability(-13),
            unavailable(
                Availability::DeviceNotPresent,
                Some(SubReason::KeyboardDisconnected)
            )
        );
    }

    #[test]
    fn companion_not_available_is_device_not_present() {
        assert_eq!(
            verify(-11),
            Classified::Outcome(Outcome::DeviceNotPresent, OutcomeDetails::default())
        );
        assert_eq!(
            availability(-11),
            unavailable(Availability::DeviceNotPresent, None)
        );
    }

    #[test]
    fn not_interactive_is_no_ui() {
        // A CLI run over SSH, or a launch agent with no GUI session.
        assert_eq!(
            verify(-1004),
            Classified::Outcome(
                Outcome::DeviceNotPresent,
                details(|d| d.sub_reason = Some(SubReason::NoUi))
            )
        );
        assert_eq!(
            availability(-1004),
            unavailable(Availability::DeviceNotPresent, Some(SubReason::NoUi))
        );
    }

    #[test]
    fn invalid_context_is_unknown() {
        // A reused or invalidated context is a bug in the package: report it raw.
        for code in [code::INVALID_CONTEXT, code::INVALID_DIMENSIONS] {
            assert_eq!(verify(code), Classified::Unknown, "{code}");
            assert_eq!(availability(code), Classified::Unknown, "{code}");
        }
    }

    #[test]
    fn other_domain_is_unknown() {
        // The same number in another domain means something else:
        // errSecMissingEntitlement is −34018 in NSOSStatusErrorDomain, and −2
        // there is not a user cancel.
        for (domain, code) in [
            ("NSOSStatusErrorDomain", -2),
            ("NSCocoaErrorDomain", -8),
            ("", -1),
        ] {
            assert_eq!(
                classify_verify(domain, code),
                Classified::Unknown,
                "{domain} {code}"
            );
            assert_eq!(
                classify_availability(domain, code),
                Classified::Unknown,
                "{domain} {code}"
            );
        }
    }

    #[test]
    fn unknown_la_code_is_unknown() {
        // A code a newer macOS might add, and neighbours of known codes.
        for code in [0, 1, -15, -1000, -1003, -1005, i64::MIN, i64::MAX] {
            assert_eq!(verify(code), Classified::Unknown, "{code}");
        }
    }

    #[test]
    fn prompt_only_codes_are_unknown_in_availability() {
        // canEvaluatePolicy shows no dialog, so these would be a surprise.
        for code in [-1, -2, -3, -4, -9] {
            assert_eq!(availability(code), Classified::Unknown, "{code}");
        }
    }

    fn la(code: i64) -> LaError {
        LaError {
            domain: LA_DOMAIN.to_owned(),
            code,
            message: format!("LAError {code}"),
        }
    }

    #[test]
    fn verify_success_is_verified_and_never_owned() {
        let answer = verify_answer(true, None).unwrap();
        assert_eq!(answer.outcome, Outcome::Verified);
        assert!(!answer.owned && !answer.window_restored && !answer.owner_in_background);
        assert_eq!(answer.details, OutcomeDetails::default());
    }

    #[test]
    fn verify_failures_carry_outcome_and_details() {
        // "Use Password…" in a biometrics-only vault unlock.
        let answer = verify_answer(false, Some(la(-3))).unwrap();
        assert_eq!(answer.outcome, Outcome::Canceled);
        assert!(answer.details.user_fallback);
        // Touch ID locked after repeated wrong fingers.
        let answer = verify_answer(false, Some(la(-8))).unwrap();
        assert_eq!(answer.outcome, Outcome::RetriesExhausted);
        assert_eq!(answer.details.locked_out, Some(true));
    }

    #[test]
    fn verify_our_cancel_is_canceled() {
        assert_eq!(verify_answer(false, Some(la(-9))), Err(CoreError::Canceled));
    }

    #[test]
    fn verify_unknown_keeps_domain_code_and_message() {
        // A code from a newer macOS reaches the app's error report raw.
        let error = LaError {
            domain: LA_DOMAIN.to_owned(),
            code: -1009,
            message: "Something new.".to_owned(),
        };
        assert_eq!(
            verify_answer(false, Some(error)),
            Err(CoreError::Os(OsError {
                code: -1009,
                message: "Something new.".to_owned(),
                domain: Some(LA_DOMAIN.to_owned()),
            }))
        );
    }

    #[test]
    fn verify_failure_without_error_is_internal() {
        assert!(matches!(
            verify_answer(false, None),
            Err(CoreError::Internal(_))
        ));
    }

    #[test]
    fn out_of_range_codes_saturate() {
        for (code, expected) in [(i64::MIN, i32::MIN), (i64::MAX, i32::MAX), (-10, -10)] {
            let CoreError::Os(os) = la(code).into_core_error() else {
                panic!("not an OS error");
            };
            assert_eq!(os.code, expected);
        }
    }

    #[test]
    fn availability_touch_id_ready() {
        let report = availability_report(Ok(()), true, Some(Ok(()))).unwrap();
        assert_eq!(report.availability, Availability::Available);
        assert_eq!(report.biometry, BiometryKind::TouchId);
        assert!(report.biometrics_only_supported);
        assert!(!report.locked_out);
    }

    #[test]
    fn availability_lockout_with_password_is_available_and_locked() {
        // After S1.9: the Mac password still works, Touch ID doesn't.
        let report = availability_report(Err(la(-8)), true, Some(Ok(()))).unwrap();
        assert_eq!(report.availability, Availability::Available);
        assert_eq!(report.biometry, BiometryKind::None);
        assert!(report.locked_out);
    }

    #[test]
    fn availability_lockout_biometrics_only_is_locked() {
        let report = availability_report(Err(la(-8)), true, None).unwrap();
        assert_eq!(report.availability, Availability::DeviceNotPresent);
        assert!(report.locked_out);
    }

    #[test]
    fn availability_clamshell_with_password_is_available_without_touch_id() {
        // MacBook closed on an external display: the password still works.
        let report = availability_report(Err(la(-6)), true, Some(Ok(()))).unwrap();
        assert_eq!(report.availability, Availability::Available);
        assert_eq!(report.biometry, BiometryKind::None);
        assert!(!report.locked_out);
    }

    #[test]
    fn availability_no_fingerprints_biometrics_only() {
        let report = availability_report(Err(la(-7)), true, None).unwrap();
        assert_eq!(report.availability, Availability::NotConfigured);
        assert_eq!(report.sub_reason, Some(SubReason::NoFingerprints));
    }

    #[test]
    fn availability_over_ssh_is_no_ui() {
        let report = availability_report(Err(la(-1004)), false, Some(Err(la(-1004)))).unwrap();
        assert_eq!(report.availability, Availability::DeviceNotPresent);
        assert_eq!(report.sub_reason, Some(SubReason::NoUi));
    }

    #[test]
    fn availability_not_touch_id_hardware_reports_no_biometry() {
        // biometryType other than Touch ID (none known on a Mac today).
        let report = availability_report(Ok(()), false, Some(Ok(()))).unwrap();
        assert_eq!(report.biometry, BiometryKind::None);
    }

    #[test]
    fn availability_unknown_error_is_an_os_error() {
        let result = availability_report(Err(la(-2)), true, Some(Err(la(-2))));
        assert!(matches!(result, Err(CoreError::Os(ref os)) if os.code == -2));
    }

    proptest! {
        #[test]
        fn any_code_in_any_domain_classifies(domain in ".{0,40}", code in any::<i64>()) {
            let _ = classify_verify(&domain, code);
            let _ = classify_availability(&domain, code);
            let _ = classify_verify(LA_DOMAIN, code);
            let _ = classify_availability(LA_DOMAIN, code);
        }
    }
}
