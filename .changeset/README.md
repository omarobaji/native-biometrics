# Changesets

Every pull request that changes the published package adds a changeset:

```bash
npm run changeset
```

Pick the bump (during `0.x`, a minor may contain breaking changes: say so and add a migration note) and write one or two sentences for the changelog, from the app developer's point of view.

The per-platform binary packages in `npm/` are versioned by the napi-rs CLI at release time to match the main package (PLAN.md Phase 7).
