# Performance

What the native layer costs, measured by `scripts/bench/bench.mjs` (`npm run bench`). These
numbers say how much overhead the package adds. They do not say how long a Windows Hello
prompt takes: that is the user, not the code.

## Baseline

Measured once on a GitHub-hosted runner, in the informational `Benchmarks · Windows release
binary` job of `ci.yml` (run 48671635227, commit 864e4f0). The same table is written to that
job's summary on every pull request.

**Environment:** GitHub Actions runner, `win32-x64`, Windows 10.0.26100 (image `win25-vs2026`),
Node v26.15.0, AMD EPYC 9V74 (4 logical CPUs). Release build of `win32-x64-msvc`.

| Measurement | Unit | Samples | Median | p95 | Max |
|---|---|---|---|---|---|
| Cold load: `require()` of the `.node` file in a fresh process | ms | 20 | 3.19 | 3.68 | 3.75 |
| `nativeInfo()`: synchronous call, no OS work (N-API call overhead) | µs/call | 5 batches | 0.58 | 0.67 | 0.67 |
| `availability()`: async round trip, asks the OS, never prompts | µs/call | 200 | 180 | 309.5 | 4031.8 |

## How to read this

- It is one run on shared hardware. Treat differences under about 2x as noise.
- Numbers from different machines are not comparable. Re-measure on the machine you care
  about with `npm run build && npm run bench`; pass `--file <path>` to measure another `.node`.
- The `availability()` row is the cost of the OS answering on a runner with no Windows Hello
  set up (the answer is a reason, not an error). On a machine with Hello configured it can differ.
- Not measured yet: arm64 and ia32, macOS, `verify()` end to end (needs a person), the
  TypeScript layer's own cost (`import "native-biometrics"`), and the helper-process
  isolation mode.
