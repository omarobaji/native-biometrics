# Handling every result

**Situation:** your support team gets tickets like "fingerprint unlock doesn't work". They need the app to show the right message for each case and log enough to diagnose the rest.

`handle-result.ts` maps **every** result code to a user-facing action. The `switch` ends with a `never` check, so when the package adds a new code in a future version, TypeScript fails your build until you handle it, instead of the new case silently falling through in production.

Pair each `log` line with [docs/ERRORS.md](../../docs/ERRORS.md): the logged `error.toString()` already contains what happened, why, the fix and a docs link.
