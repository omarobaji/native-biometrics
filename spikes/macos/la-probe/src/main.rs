//! la-probe: asks `LocalAuthentication` one question per run and prints the
//! answer as one JSON line, for the macOS hardware spikes S1–S8
//! (docs/plans/MACOS-RUNBOOK.md, MAC-007/008/009; steps in ../README.md).
//!
//! Throwaway spike code (spikes/README.md): never imported by crates/ or
//! packages/. It still follows the threading plan of MAC-013 in miniature:
//! the thread that creates the `LAContext` (here the main thread) is the only
//! one that calls it, including `invalidate()`; the reply block, which the
//! framework runs on its own queue, only sends plain data back.

use std::fmt::Write as _;
use std::process::{Command, ExitCode};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::Bool;
use objc2_foundation::{NSError, NSString};
use objc2_local_authentication::{LABiometryType, LAContext, LAPolicy};

const USAGE: &str = "\
la-probe: LocalAuthentication probe for the macOS spikes (one JSON line per result)

USAGE
  la-probe info
  la-probe availability [--policy biometrics|any] [--label TEXT]
  la-probe verify [--policy biometrics|any] [--reason TEXT | --reason-length N]
                  [--cancel-after MS] [--wait MS] [--fallback-title TEXT]
                  [--cancel-title TEXT] [--label TEXT]

POLICIES
  any         LAPolicyDeviceOwnerAuthentication (Touch ID, Mac password, Watch); default
  biometrics  LAPolicyDeviceOwnerAuthenticationWithBiometrics (Touch ID only)

NOTES
  availability without --policy checks both policies.
  --reason-length N builds a ruler text (`........10........20…`) to see where macOS cuts it.
  --cancel-after MS calls invalidate() after MS if the user has not answered (spike: does the
  dialog close? which code arrives?). --wait MS gives up after MS (default 300000) and invalidates.
  --fallback-title \"\" hides the \"Use Password…\" button (biometrics policy).
  --label TEXT is copied into the output, to tag a scenario (\"S1 cancel\", \"S5 second\").
";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = args.first() else {
        eprint!("{USAGE}");
        return ExitCode::from(2);
    };
    let options = match Options::parse(args.get(1..).unwrap_or_default()) {
        Ok(options) => options,
        Err(problem) => {
            eprintln!("la-probe: {problem}\n\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    match command.as_str() {
        "info" => println!("{}", info_json()),
        "availability" => {
            let policies = match options.policy {
                Some(policy) => vec![policy],
                None => vec![PolicyChoice::Biometrics, PolicyChoice::Any],
            };
            for policy in policies {
                println!("{}", availability(policy, &options));
            }
        }
        "verify" => println!("{}", verify(&options)),
        "help" | "--help" | "-h" => print!("{USAGE}"),
        other => {
            eprintln!("la-probe: unknown command {other:?}\n\n{USAGE}");
            return ExitCode::from(2);
        }
    }
    ExitCode::SUCCESS
}

// ---------------------------------------------------------------- options

#[derive(Clone, Copy, Debug)]
enum PolicyChoice {
    Biometrics,
    Any,
}

impl PolicyChoice {
    fn la(self) -> LAPolicy {
        match self {
            Self::Biometrics => LAPolicy::DeviceOwnerAuthenticationWithBiometrics,
            Self::Any => LAPolicy::DeviceOwnerAuthentication,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Self::Biometrics => "biometrics",
            Self::Any => "any",
        }
    }
}

#[derive(Default)]
struct Options {
    policy: Option<PolicyChoice>,
    reason: Option<String>,
    reason_length: Option<usize>,
    cancel_after_ms: Option<u64>,
    wait_ms: Option<u64>,
    fallback_title: Option<String>,
    cancel_title: Option<String>,
    label: Option<String>,
}

impl Options {
    fn parse(args: &[String]) -> Result<Self, String> {
        let mut options = Self::default();
        let mut iter = args.iter();
        while let Some(flag) = iter.next() {
            let mut value = || {
                iter.next()
                    .cloned()
                    .ok_or_else(|| format!("{flag} needs a value"))
            };
            match flag.as_str() {
                "--policy" => {
                    options.policy = Some(match value()?.as_str() {
                        "biometrics" => PolicyChoice::Biometrics,
                        "any" => PolicyChoice::Any,
                        other => return Err(format!("unknown policy {other:?}")),
                    });
                }
                "--reason" => options.reason = Some(value()?),
                "--reason-length" => options.reason_length = Some(number(flag, &value()?)?),
                "--cancel-after" => options.cancel_after_ms = Some(number(flag, &value()?)?),
                "--wait" => options.wait_ms = Some(number(flag, &value()?)?),
                "--fallback-title" => options.fallback_title = Some(value()?),
                "--cancel-title" => options.cancel_title = Some(value()?),
                "--label" => options.label = Some(value()?),
                other => return Err(format!("unknown option {other:?}")),
            }
        }
        Ok(options)
    }

    fn reason_text(&self) -> String {
        if let Some(length) = self.reason_length {
            return ruler(length);
        }
        self.reason
            .clone()
            .unwrap_or_else(|| "unlock the la-probe test vault".to_owned())
    }
}

fn number<T: std::str::FromStr>(flag: &str, text: &str) -> Result<T, String> {
    text.parse()
        .map_err(|_| format!("{flag} needs a whole number, got {text:?}"))
}

/// `........10........20…` cut to `length` characters, so a screenshot shows
/// exactly where macOS truncates the reason (spike S1).
fn ruler(length: usize) -> String {
    let mut text = String::with_capacity(length + 10);
    let mut mark = 10;
    while text.len() < length {
        let _ = write!(text, "{mark:.>10}");
        mark += 10;
    }
    text.truncate(length);
    text
}

// ---------------------------------------------------------------- probes

/// What the reply block hands back: plain data only, no Objective-C objects.
struct Reply {
    success: bool,
    error: Option<ErrorInfo>,
    at: Instant,
}

struct ErrorInfo {
    domain: String,
    code: i64,
    description: String,
}

impl ErrorInfo {
    fn from_ns(error: &NSError) -> Self {
        Self {
            domain: error.domain().to_string(),
            code: i64::try_from(error.code()).unwrap_or(i64::MIN),
            description: error.localizedDescription().to_string(),
        }
    }
}

fn availability(policy: PolicyChoice, options: &Options) -> String {
    let started = Instant::now();
    // SAFETY: a fresh context, used only on this thread.
    let context = unsafe { LAContext::new() };
    // SAFETY: the policy is one of the two documented values.
    let result = unsafe { context.canEvaluatePolicy_error(policy.la()) };
    let ms = started.elapsed().as_millis();
    // SAFETY: documented as valid after canEvaluatePolicy has run.
    let biometry = unsafe { context.biometryType() };
    let mut json = Json::new("availability", options);
    json.str("policy", policy.name());
    json.bool("ok", result.is_ok());
    if let Err(error) = &result {
        json.error(&ErrorInfo::from_ns(error));
    }
    json.str("biometryType", biometry_name(biometry));
    json.num("ms", ms);
    json.finish()
}

fn verify(options: &Options) -> String {
    let policy = options.policy.unwrap_or(PolicyChoice::Any);
    let reason = options.reason_text();
    let mut json = Json::new("verify", options);
    json.str("policy", policy.name());
    json.num("reasonChars", reason.chars().count());
    if reason.is_empty() {
        // An empty reason makes LocalAuthentication raise NSInvalidArgumentException,
        // which would abort this process (COMPETITIVE.md E5). The real core rejects it
        // in Rust (MAC-015); the probe refuses too.
        json.bool("ok", false);
        json.str("refused", "empty reason: not passed to LocalAuthentication");
        return json.finish();
    }

    // SAFETY: a fresh context, used only on this thread.
    let context = unsafe { LAContext::new() };
    if let Some(title) = &options.fallback_title {
        // SAFETY: valid NSString; "" hides the fallback button (documented).
        unsafe { context.setLocalizedFallbackTitle(Some(&NSString::from_str(title))) };
    }
    if let Some(title) = &options.cancel_title {
        // SAFETY: valid NSString.
        unsafe { context.setLocalizedCancelTitle(Some(&NSString::from_str(title))) };
    }

    let (sender, inbox) = mpsc::channel::<Reply>();
    let reply = RcBlock::new(move |success: Bool, error: *mut NSError| {
        // Runs on a LocalAuthentication queue. A panic must not unwind into
        // Objective-C, so nothing here can panic: no indexing, no unwrap.
        // SAFETY: the framework passes either null or a valid NSError for this call.
        let error = unsafe { error.as_ref() }.map(ErrorInfo::from_ns);
        let _ = sender.send(Reply {
            success: success.as_bool(),
            error,
            at: Instant::now(),
        });
    });

    let reason_ns: Retained<NSString> = NSString::from_str(&reason);
    let started = Instant::now();
    // SAFETY: non-empty reason (checked above), documented policy, a block with
    // the documented signature that lives until this function returns.
    unsafe { context.evaluatePolicy_localizedReason_reply(policy.la(), &reason_ns, &reply) };

    let wait = Duration::from_millis(options.wait_ms.unwrap_or(300_000));
    let first_wait = options
        .cancel_after_ms
        .map_or(wait, |ms| Duration::from_millis(ms).min(wait));
    if let Ok(answer) = inbox.recv_timeout(first_wait) {
        json.str("ended", "user_or_system");
        json.reply(&answer, started);
    } else {
        let reason = if options.cancel_after_ms.is_some() {
            "cancel_after"
        } else {
            "wait_expired"
        };
        let invalidated_at = Instant::now();
        // SAFETY: same thread that created the context.
        unsafe { context.invalidate() };
        json.str("ended", reason);
        json.num(
            "invalidateAtMs",
            invalidated_at.duration_since(started).as_millis(),
        );
        if let Ok(answer) = inbox.recv_timeout(Duration::from_secs(10)) {
            json.num(
                "replyAfterInvalidateMs",
                answer
                    .at
                    .saturating_duration_since(invalidated_at)
                    .as_millis(),
            );
            json.reply(&answer, started);
        } else {
            json.str("afterInvalidate", "no reply within 10 s");
        }
    }
    // SAFETY: same thread; read after the evaluation for the record.
    json.str(
        "biometryType",
        biometry_name(unsafe { context.biometryType() }),
    );
    json.finish()
}

fn biometry_name(kind: LABiometryType) -> &'static str {
    match kind {
        LABiometryType::None => "none",
        LABiometryType::TouchID => "touch_id",
        LABiometryType::FaceID => "face_id",
        LABiometryType::OpticID => "optic_id",
        _ => "other",
    }
}

/// `LAError` names from `LAError.h`, for reading the output; the number is what counts.
fn la_code_name(code: i64) -> &'static str {
    match code {
        -1 => "authenticationFailed",
        -2 => "userCancel",
        -3 => "userFallback",
        -4 => "systemCancel",
        -5 => "passcodeNotSet",
        -6 => "biometryNotAvailable",
        -7 => "biometryNotEnrolled",
        -8 => "biometryLockout",
        -9 => "appCancel",
        -10 => "invalidContext",
        -11 => "companionNotAvailable",
        -12 => "biometryNotPaired",
        -13 => "biometryDisconnected",
        -14 => "invalidDimensions",
        -1004 => "notInteractive",
        _ => "unknown",
    }
}

// ---------------------------------------------------------------- environment

fn info_json() -> String {
    let mut json = Json::new("info", &Options::default());
    json.str("macos", &run("sw_vers", &["-productVersion"]));
    json.str("build", &run("sw_vers", &["-buildVersion"]));
    json.str("hardware", &run("sysctl", &["-n", "hw.model"]));
    json.str("binaryArch", std::env::consts::ARCH);
    // 1 when this process runs under Rosetta (spike S8).
    json.str("rosetta", &run("sysctl", &["-n", "sysctl.proc_translated"]));
    let exe = std::env::current_exe()
        .map(|path| path.display().to_string())
        .unwrap_or_default();
    json.bool("insideAppBundle", exe.contains(".app/Contents/MacOS/"));
    json.str("executable", &exe);
    let parent = std::os::unix::process::parent_id().to_string();
    json.str("parent", &run("ps", &["-o", "comm=", "-p", &parent]));
    json.str(
        "terminal",
        &std::env::var("TERM_PROGRAM").unwrap_or_default(),
    );
    json.bool("ssh", std::env::var_os("SSH_CONNECTION").is_some());
    json.finish()
}

fn run(program: &str, args: &[&str]) -> String {
    Command::new(program)
        .args(args)
        .output()
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_owned())
        .unwrap_or_default()
}

// ---------------------------------------------------------------- output

/// One flat JSON object per line, without a serde dependency.
struct Json(Vec<String>);

impl Json {
    fn new(probe: &str, options: &Options) -> Self {
        let mut json = Self(Vec::new());
        json.str("probe", probe);
        if let Some(label) = &options.label {
            json.str("label", label);
        }
        json
    }
    fn str(&mut self, key: &str, value: &str) {
        self.0.push(format!("\"{key}\":\"{}\"", escape(value)));
    }
    fn bool(&mut self, key: &str, value: bool) {
        self.0.push(format!("\"{key}\":{value}"));
    }
    fn num(&mut self, key: &str, value: impl std::fmt::Display) {
        self.0.push(format!("\"{key}\":{value}"));
    }
    fn error(&mut self, error: &ErrorInfo) {
        self.str("domain", &error.domain);
        self.num("code", error.code);
        if error.domain == "com.apple.LocalAuthentication" {
            self.str("codeName", la_code_name(error.code));
        }
        self.str("description", &error.description);
    }
    fn reply(&mut self, reply: &Reply, started: Instant) {
        self.bool("ok", reply.success);
        if let Some(error) = &reply.error {
            self.error(error);
        }
        self.num(
            "ms",
            reply.at.saturating_duration_since(started).as_millis(),
        );
    }
    fn finish(self) -> String {
        format!("{{{}}}", self.0.join(","))
    }
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out
}
