# Scenario map

Markdown version of the design canvas. Every scenario the package must handle, who owns it, and what should happen. The plan ([PLAN.md](../PLAN.md)) maps each scenario ID to the phase that delivers it.

**Owners**
- **Package**: the package fixes or handles it.
- **App**: a normal outcome; the app decides the UX.
- **OS**: a limit of the machine or policy; the package reports it clearly.

## 1. Principles

| ID | Principle | Meaning |
|---|---|---|
| P1 | Never throws on import | A missing or blocked binary becomes an "unavailable" answer with a reason, not a crash at startup |
| P2 | Never blocks the main thread | Every call is async with a timeout and AbortSignal; optional out-of-process mode |
| P3 | Never crashes the process | Rust panics and OS failures become JS errors; no unchecked V8 calls, no unobserved exceptions |
| P4 | Every outcome has a name | Typed result codes, raw HRESULT kept, optional logger |

## 2. Pipeline stages

### Stage 1 — Load (the native binary is found and loaded)
| ID | Scenario | Owner |
|---|---|---|
| L1 | Prebuilt binary picked per OS and CPU (x64, arm64) | Package |
| L2 | No C++ runtime DLLs needed (static CRT) | Package |
| L3 | Missing optional dependency → clear install error | Package |
| L4 | File inside the ASAR archive → detected, explained | Package |
| L5 | Antivirus quarantines the `.node` file | OS |
| L6 | Load hangs or fails → isolation mode + watchdog | Package |

Tests: L1, L3, L4, L5 are covered by `packages/native-biometrics/test/loader/loader.test.ts` (the "import-never-throws matrix" block: missing binary, wrong platform or CPU, wrong arch, corrupted file, ABI mismatch, file inside `app.asar`, blocked load, wrong export shape; each row also runs through the in-process driver). L6 is covered by `test/isolation/process.test.ts`. L2 (static CRT) is checked by the DLL import gate in `binaries.yml` and by manual row M12.

### Stage 2 — Check (can this machine prompt right now?)
| ID | Scenario | Owner |
|---|---|---|
| C1 | Available | Package |
| C2 | No Windows Hello PIN set up for this user | OS |
| C3 | Biometrics disabled by company policy | OS |
| C4 | No sensor (lid closed, reader unplugged) | OS |
| C5 | Remote Desktop or locked session | OS |
| C6 | Unsupported OS or platform → plain "no" | Package |

### Stage 3 — Prompt (the OS dialog is shown)
| ID | Scenario | Owner |
|---|---|---|
| R1 | Dialog owned by the app window (HWND) | Package |
| R2 | Window minimized, hidden or tray-only | App |
| R3 | Dialog opens behind other windows | OS |
| R4 | Second request while one is open | Package |
| R5 | App quits or window closes mid-prompt | Package |
| R6 | User walks away → timeout | Package |

### Stage 4 — Result (one typed answer)
`verified` · `canceled` · `retries_exhausted` · `device_busy` · `aborted` / `timeout` · `unknown` with code + HRESULT. Full table in section 3.

### Stage 5 — Act (the app responds)
| ID | Scenario | Owner |
|---|---|---|
| A1 | Unlock or confirm the action | App |
| A2 | Fall back to password | App |
| A3 | Offer retry, with a limit | App |
| A4 | Point to Windows Settings to set up Hello | App |
| A5 | Log the outcome for support | App |
| A6 | Choose: prompt on launch or on click | App |

## 3. Outcomes and error contract

| Code | When it happens in production | Owner | Recommended app response |
|---|---|---|---|
| `verified` | Fingerprint, face or PIN accepted | App | Unlock or confirm. No message needed |
| `canceled` | User pressed Cancel or Esc, or chose "use password" | App | Show the password field quietly; do not re-prompt |
| `retries_exhausted` | Too many failed scans; biometrics locked until PIN is used | OS | Fall back to password and say why in one line |
| `device_busy` | Another prompt holds the sensor (sign-in, UAC) | OS | Offer "Try again" after a short delay |
| `not_configured` | No Windows Hello PIN on this machine | OS | Hide the option; link to sign-in settings |
| `disabled_by_policy` | IT disabled biometrics (Group Policy, Intune) | OS | Hide the option; "managed by your organization" |
| `device_not_present` | No sensor: docked with lid closed, USB reader unplugged | OS | Offer password; re-check on window focus |
| `unsupported_platform` | Linux without support, old Windows, no window system | Package | `isAvailable()` false; never show the option |
| `timeout` | No answer within the limit | Package | Cancel prompt, fall back, log |
| `aborted` | App called abort: window closed, logout, route change | Package | Nothing to show |
| `already_in_progress` | Second call while a prompt is open | Package | Ignore, or await the pending result |
| `window_unavailable` | Window handle stale, destroyed or not shown | Package | Show the window first, or prompt unowned |
| `native_load_failed` | Binary missing, wrong CPU, quarantined, inside ASAR | Package | Treat as unavailable; log the details |
| `helper_failed` | Isolation mode: helper crashed or did not start in time | Package | Fall back; helper restarts next call |
| `unknown` | Any other OS failure; HRESULT and message kept | Package | Fall back; send code to telemetry |

## 4. Unlock screen states (app UI)

| ID | State | What the user sees | Notes |
|---|---|---|---|
| U1 | Ready | "Unlock with Windows Hello" + "Use password instead" | Only when `isAvailable()` is true |
| U2 | Waiting | Disabled "Waiting for Windows Hello…" + "Cancel and use password" | Blocks double clicks; Cancel calls abort |
| U3 | Verified | "Unlocked", continue | No celebration |
| U4 | Fallback | Password field + one-line reason when useful | e.g. "Too many attempts…" |

## 5. Window and session scenarios

| ID | Scenario | Real situation | Package does | App does | Owner |
|---|---|---|---|---|---|
| W1 | Prompt owned by the app window | User clicks Unlock in the main window | Passes HWND; dialog on top of that window | Pass the BrowserWindow | Package |
| W2 | Window minimized or hidden | Auto-lock fires while minimized | `ifWindowHidden`: restore / fail / unowned | Pick a policy; restore is usually best | App |
| W3 | Tray-only app, no window | Background agent approves an action | Prompts unowned, warns in log | Show a small window first | App |
| W4 | Dialog behind other windows | Known Windows focus bug (Bitwarden, 1Password hit it) | Optional focus assist, off by default, logged | Enable only if users report it | OS |
| W5 | Multiple monitors, mixed scaling | Window on 4K screen, laptop at 150% | Dialog follows owner window's monitor | Nothing | Package |
| W6 | Prompt on launch vs on click | App starts with Windows, auto-prompts behind desktop | Helper says whether window is visible and in front | Auto-prompt only when focused | App |
| W7 | Double click, parallel calls | Double-click on Unlock; two windows ask | Single flight: share result or `already_in_progress` | Disable button while waiting | Package |
| W8 | Window closed / app quitting mid-prompt | User closes app with dialog open | Cancels OS request, resolves `aborted`, clean shutdown | Nothing | Package |
| W9 | Sleep, resume, screen lock | Lid closed with prompt open | Cancels on suspend/lock, emits event | Re-check availability on resume | Package |
| W10 | Remote Desktop / virtual desktops | Support connects over RDP | Availability reports not usable, with reason | Hide option in remote sessions | OS |
| W11 | Message text and translation | App ships in Arabic, French, English | Accepts reason as given up to 250 characters (code points, so Arabic counts like Latin); warns above 200; `invalid_argument` above 250 | Short translated reason, no secrets | App |
| W12 | Prompt requested from renderer | React screen confirms a payment | IPC handler accepting only trusted windows | Expose one function via preload | Package |

### Unlock sessions (S1–S8, experimental; `createUnlockSession`, `test/unit/unlock-session.test.ts`)

| ID | Scenario | Real situation | Package does | App does | Owner |
|---|---|---|---|---|---|
| S1 | Prompt only while locked | User opens three protected screens in a minute | `unlock()` prompts once, then answers `{ ok: true }` from the session | One session per app; call `unlock()` before each protected action | Package |
| S2 | Grace period | The grace time runs out, or the clock jumps after sleep | Locks at `graceMs`; also checks the clock, so a late timer cannot extend it | Choose a short `graceMs` | Package |
| S3 | Re-lock on lock screen, suspend, idle | User locks the PC or leaves for lunch | Re-locks on signals from the injected `powerEvents`; Electron entry has `electronPowerEvents()` | Plain Node: pass your own `powerEvents`, else only the grace period applies | App |
| S4 | Concurrent unlock | Two screens call `unlock()` together | Share one prompt and one result | Nothing | Package |
| S5 | Failed prompt | User cancels or the OS refuses | Stays locked; normal result code returned | Show the fallback as usual | Package |
| S6 | Lock during a prompt | Screen locks while the dialog is open | Cancels the prompt, stays locked; a late success is reported as `aborted`, never kept | Nothing | Package |
| S7 | `lock()`, `onLock`, `dispose()` | App locks on logout or quit | `lock()` idempotent; `onLock(reason)` only on a real unlocked → locked change; `dispose()` unsubscribes | Hide protected content in `onLock` | Package |
| S8 | Invalid arguments | `graceMs` is 0, a string or missing | `invalid_argument` thrown at creation | Fix the call | Package |

## 6. Install, build, ship, run

### Known failure modes of compiled native modules
| ID | Failure mode | What prevents it |
|---|---|---|
| I1 | A CI image changes and prebuilt binaries hosted elsewhere are no longer downloadable | Binaries live inside versioned npm packages on the registry |
| I2 | Compiling from source fails against newer Node headers | Nothing compiles on install; Node-API binary works across versions |
| I3 | A build ships without its native files and nothing flags it | Packaging check + CI smoke test fail the build loudly |
| I4 | Machines without the VC++ runtime are missing vcruntime140 and friends | Static CRT; CI gate fails if any runtime DLL is linked |
| I5 | A synchronous native load on the main process freezes the app | Lazy guarded load; optional helper process with watchdog |

### Isolation modes
| Mode | What | Cost |
|---|---|---|
| `none` (default) | Lazy in-process load, async calls with timeout | Fastest; a hard OS hang would still affect this process |
| `worker` | Load and run on a worker thread | Small overhead; a native crash still ends the app |
| `process` | Electron utilityProcess / child process, watchdog, auto-restart | Most robust; one IPC hop per call |

### Checks per stage
| ID | Stage | Item | Owner |
|---|---|---|---|
| D1 | Install | npm, pnpm and Yarn pick the right binary automatically | Package |
| D2 | Install | Optional deps skipped → clear error naming the fix | Package |
| D3 | Install | Works behind company registries and offline mirrors | Package |
| D4 | Install | No Python, Visual Studio or Windows SDK needed | Package |
| D5 | Install | Lockfile shared by macOS and Windows devs: documented | App |
| D6 | CI | Binaries for win x64/arm64, mac x64/arm64 | Package |
| D7 | CI | Gate on linked DLLs: no vcruntime, msvcp, vccorlib | Package |
| D8 | CI | Smoke test on a clean image without VC++ runtime | Package |
| D9 | CI | Signed `.node` files | Package |
| D10 | CI | Provenance on each npm release | Package |
| D11 | Package | Ready config for electron-builder and Forge | Package |
| D12 | Package | `.node` outside the ASAR; detected if not | Package |
| D13 | Package | Universal macOS build | Package |
| D14 | Package | Auto-updates replacing a locked `.node` on Windows | App |
| D15 | Package | Self-check command inside a packaged build | Package |
| D16 | Run | Main process, worker or helper process | Package |
| D17 | Run | Renderer access only through a safe preload bridge | Package |
| D18 | Run | Survives sleep, resume, lock and user switch | Package |
| D19 | Run | Clean shutdown with a prompt open | Package |
| D20 | Run | Logger hook into the app's own logs | App |

## 7. Developer experience

| ID | Item |
|---|---|
| X1 | Typed promise API: `isAvailable()`, `verify()`, `createBiometrics()` |
| X2 | Mock driver forces any result code; app tests run on Linux CI |
| X3 | Simulate slow prompts, timeouts, helper crashes |
| X4 | Self-check command inside a packaged build |
| X5 | Each scenario in this file becomes a test case |
| X6 | NodeRT numeric results map to names (0 verified … 6 canceled) |
| X7 | Callbacks become promises; types match the import path |
| X8 | No VC++ runtime DLLs to ship next to the binary |
| X9 | Out-of-process isolation available as `isolation: "process"` |
| X10 | Events for load, prompt start, prompt end with duration |
| X11 | Every failure carries code, HRESULT, OS message |
| X12 | No personal data or reason text in logs by default (`test/unit/logging.test.ts`) |
| X13 | Pluggable logger; debug mode via environment variable `NATIVE_BIOMETRICS_DEBUG=1` (`test/unit/logging.test.ts`) |

### Option layers (decision 0022, feature 0004; `test/unit/options-resolve.test.ts`, `test/electron/electron-security.test.ts`)

| ID | Item |
|---|---|
| O1 | The app's `defaults` apply to every call that leaves an option out |
| O2 | `platforms.<os>` overrides `defaults` on that platform only; `reason` can differ per platform |
| O3 | A call overrides the app's layers when the option is not locked |
| O4 | A call (or a renderer through IPC) that changes a locked option gets `invalid_argument`; the same value is allowed |
| O5 | The renderer may pass only `rendererOptions` (default `reason`, `timeoutMs`); `resolveOptions` sets options per window; a throwing resolver refuses the call |
| O6 | `allowDevicePassword: false` on Windows: `"fail"` answers `unsupported_platform` without prompting, `"warn"` prompts and logs `option.unsupported` |

## 8. Platform plan

| Capability | Windows | macOS | Linux |
|---|---|---|---|
| Consent prompt | v1 · Windows Hello | v1 · Touch ID | later · polkit / fprintd |
| Owner window | v1 · window handle | System places it | — |
| Detailed availability | v1 | v1 | later |
| Lockout detected | v1 | v1 | later |
| Device password fallback | PIN, part of Hello | Mac password option | System password |
| Secret tied to the prompt | experimental · Windows Hello key | later · Keychain | later |
| CPU builds | x64, arm64 | x64, arm64 | x64 |
