// Renderer: the unlock screen. Four states: ready → waiting → verified | fallback.
// "Lock again" returns to ready, as auto-lock would in a real app.
import type { BiometricsBridge, ResultCode } from "native-biometrics/electron/preload";

declare global {
  interface Window {
    biometrics: BiometricsBridge;
  }
}

// Fail loudly, with the selector, if index.html and this file drift apart.
function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Unlock screen: ${selector} is missing from index.html`);
  return found;
}

const button = element<HTMLButtonElement>("#unlock-biometric");
const cancelButton = element<HTMLButtonElement>("#cancel");
const passwordForm = element<HTMLFormElement>("#password-form");
const hint = element<HTMLParagraphElement>("#hint");
const home = element<HTMLElement>("#home");
const lockButton = element<HTMLButtonElement>("#lock");
// Set by main from EXAMPLE_TIMEOUT_MS (testing); undefined = the package default.
const timeoutParam = Number(new URLSearchParams(location.search).get("timeoutMs"));
const timeoutMs = timeoutParam > 0 ? timeoutParam : undefined;

// The OS method, for labels: "Touch ID" on a Mac, "Windows Hello" on Windows.
// isAvailable() says which; "none" means only the device password works right
// now (a Mac with Touch ID locked or its lid closed).
let method = "Windows Hello";

function methodFor(biometryType: string | undefined): string {
  if (biometryType === "touch_id") return "Touch ID";
  if (biometryType === "none") return "your device password";
  return "Windows Hello";
}

// One short line per outcome. Silence is fine for "the user chose to".
function fallbackHint(code: ResultCode): string {
  const hints: Partial<Record<ResultCode, string>> = {
    retries_exhausted: "Too many attempts. Enter your password to continue.",
    device_busy: `${method} is busy. Try again in a moment, or use your password.`,
    timeout: `${method} timed out. Enter your password to continue.`,
    prompt_still_open: "Close the open Windows Hello window first, or use your password.",
  };
  return hints[code] ?? "";
}

function showReady() {
  home.hidden = true;
  passwordForm.hidden = true;
  cancelButton.hidden = true;
  hint.textContent = "";
  button.hidden = false;
  button.disabled = false;
  button.textContent = `Unlock with ${method}`;
}

function showUnlocked() {
  button.hidden = true;
  cancelButton.hidden = true;
  passwordForm.hidden = true;
  hint.textContent = "";
  home.hidden = false;
}

function showFallback(code?: ResultCode) {
  button.hidden = true;
  cancelButton.hidden = true;
  passwordForm.hidden = false;
  hint.textContent = code ? fallbackHint(code) : "";
  passwordForm.querySelector("input")?.focus();
}

async function init() {
  const availability = await window.biometrics.isAvailable();
  if (!availability.available) {
    // not_configured, disabled_by_policy, native_load_failed, ... all mean: use password.
    showFallback();
    return;
  }
  method = methodFor(availability.biometryType);
  showReady(); // state 1: ready
}

button.addEventListener("click", async () => {
  button.disabled = true; // state 2: waiting (also blocks double clicks)
  button.textContent = `Waiting for ${method}…`;
  cancelButton.hidden = false;

  // The reason comes from the main process (client defaults), with macOS wording.
  const result = await window.biometrics.verify({ timeoutMs });

  if (result.ok) {
    showUnlocked(); // state 3: verified; main already unlocked the vault
    return;
  }
  showFallback(result.code); // state 4: fallback
});

cancelButton.addEventListener("click", () => {
  void window.biometrics.cancel(); // resolves the pending verify() with "aborted"
});

lockButton.addEventListener("click", () => {
  showReady();
});

void init();
