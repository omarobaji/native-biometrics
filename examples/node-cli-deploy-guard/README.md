# Node CLI: confirm the operator before a production deploy

**Situation:** an internal deploy tool runs from engineers' laptops. Deploying to production must be confirmed by the person at the keyboard, not by a script that happens to have the credentials.

## What it shows

- Plain Node, no Electron, no window. The prompt is unowned; the package logs a warning about that, which is expected here.
- `isAvailable()` first, with a clear message when Windows Hello is not set up.
- A 30-second timeout, so an unattended terminal does not hang a CI job.
- Distinct exit codes, so wrapper scripts can tell "refused" from "could not ask".

| Exit code | Meaning |
|---|---|
| 0 | Confirmed; deploy continues |
| 1 | User refused or timed out |
| 2 | Could not ask (not set up, policy, binary failed to load) |

## Run

```bash
npx tsx deploy-guard.ts production
```

> This confirms presence and consent; it is not a substitute for real access control on the deploy target.
