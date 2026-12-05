// Renderer: the unlock screen. Four states: ready → waiting → verified | fallback.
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

// One short line per outcome. Silence is fine for "the user chose to".
const fallbackHint: Partial<Record<ResultCode, string>> = {
  retries_exhausted: "Too many attempts. Enter your password to continue.",
  device_busy: "Windows Hello is busy. Try again in a moment, or use your password.",
  timeout: "Windows Hello timed out. Enter your password to continue.",
};

function showFallback(code?: ResultCode) {
  button.hidden = true;
  cancelButton.hidden = true;
  passwordForm.hidden = false;
  hint.textContent = (code && fallbackHint[code]) ?? "";
  passwordForm.querySelector("input")?.focus();
}

async function init() {
  const availability = await window.biometrics.isAvailable();
  if (!availability.available) {
    // not_configured, disabled_by_policy, native_load_failed, ... all mean: use password.
    showFallback();
    return;
  }
  button.hidden = false; // state 1: ready
}

button.addEventListener("click", async () => {
  button.disabled = true; // state 2: waiting (also blocks double clicks)
  button.textContent = "Waiting for Windows Hello…";
  cancelButton.hidden = false;

  const result = await window.biometrics.verify({ reason: "Unlock your workspace" });

  if (result.ok) {
    location.hash = "#/home"; // state 3: verified; main already unlocked the vault
    return;
  }
  showFallback(result.code); // state 4: fallback
});

cancelButton.addEventListener("click", () => {
  void window.biometrics.cancel(); // resolves the pending verify() with "aborted"
});

void init();
