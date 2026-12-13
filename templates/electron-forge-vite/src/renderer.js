// Renderer: Windows Hello first, your password form whenever Hello cannot or will not answer.
const unlock = document.querySelector("#unlock");
const form = document.querySelector("#password-form");
const hint = document.querySelector("#hint");
const home = document.querySelector("#home");

function showPassword(message) {
  unlock.hidden = true;
  form.hidden = false;
  hint.textContent = message;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  // Replace with your own password check, in the main process.
  form.hidden = true;
  home.hidden = false;
});

unlock.addEventListener("click", async () => {
  unlock.disabled = true;
  const result = await window.biometrics.verify({});
  if (result.ok) {
    unlock.hidden = true;
    home.hidden = false;
    return;
  }
  // Every non-ok result has a code. "canceled" is a choice, not an error: no message.
  showPassword(
    result.code === "canceled" ? "" : "Windows Hello did not unlock. Use your password.",
  );
});

void (async () => {
  const availability = await window.biometrics.isAvailable();
  if (availability.available) unlock.hidden = false;
  else showPassword("Windows Hello is not set up on this device. Use your password.");
})();
