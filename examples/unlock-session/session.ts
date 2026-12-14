// Unlock session (experimental): prompt once, stay unlocked for a short time, re-lock on signals.
import { biometrics, createUnlockSession, type PowerEvents } from "native-biometrics";

// Plain Node has no lock-screen or suspend signal of its own. Pass the ones your host has;
// without `powerEvents` only `graceMs` and `lock()` re-lock. In Electron, use
// `electronPowerEvents()` from "native-biometrics/electron" instead (see README).
const powerEvents: PowerEvents = {
  onLock: (callback) => {
    process.on("SIGUSR2", callback); // stand-in for your platform's lock signal
    return () => void process.off("SIGUSR2", callback);
  },
};

const session = createUnlockSession({
  client: biometrics,
  graceMs: 2 * 60_000, // stay unlocked for two minutes
  relockOnLock: true,
  powerEvents,
  verifyOptions: { reason: "Open the secrets list", timeoutMs: 30_000 },
});

session.onLock((why) => console.log(`locked (${why}): hide the secrets`));

export async function showSecrets(): Promise<string[] | undefined> {
  // Prompts only while locked; two screens calling this at once share one prompt.
  const result = await session.unlock();
  if (!result.ok) {
    console.error(result.error.toString());
    return undefined; // a failed prompt leaves the session locked
  }
  return ["api-token", "deploy-key"];
}
