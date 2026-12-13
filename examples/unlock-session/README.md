# Unlock session: prompt once, stay unlocked for a moment (experimental)

**Situation:** an app shows several protected screens. Asking for Windows Hello on every click is tiring; asking never is unsafe. A session prompts when locked, stays unlocked for `graceMs`, and locks again when the screen locks, the machine suspends or the user is idle.

## What it shows

- `createUnlockSession({ client, graceMs, powerEvents, ... })`; `unlock()` prompts only while locked.
- `onLock(reason)` to hide protected content; `lock()` for a manual logout.
- Plain Node must pass its own `powerEvents`; in Electron use the ready-made source:

```ts
import { createUnlockSession } from "native-biometrics";
import { electronPowerEvents } from "native-biometrics/electron";

const session = createUnlockSession({
  client: biometrics,
  graceMs: 120_000,
  relockOnIdleMs: 300_000,
  powerEvents: electronPowerEvents(), // call after the app is ready
});
```

The API is **experimental**: its shape may change in a minor release. Tests: `createMockPowerEvents()` from `native-biometrics/testing`.

## Run

```bash
npx tsx session.ts
```
