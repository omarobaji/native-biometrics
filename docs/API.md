# API reference

The reference is generated from the TSDoc comments and types in
`packages/native-biometrics/src` with [TypeDoc](https://typedoc.org). It is not
committed (`docs/api/` is git-ignored); CI builds it on every pull request and
uploads it as the `api-reference` artifact of the `TypeScript · Node 26` job.

Entry points covered: `native-biometrics`, `native-biometrics/electron`,
`native-biometrics/electron/preload`, `native-biometrics/nodert`,
`native-biometrics/testing` and `native-biometrics/experimental`.

## Build it locally

```sh
npm run docs:api   # writes docs/api/ (open docs/api/index.html)
```

The build fails on any TypeDoc warning (`treatWarningsAsErrors`), including a type
that appears in a public signature but is not exported.

## Why a separate toolchain

TypeDoc supports TypeScript up to 6.0 and this repository builds with
TypeScript 7. The generator therefore has its own `package.json` and lockfile in
`tools/typedoc/` that pin TypeScript 6; it only reads the sources and never
touches the published package. Revisit when a TypeDoc release supports 7.

For the behaviour behind the types, see [ERRORS.md](ERRORS.md) and the README.
