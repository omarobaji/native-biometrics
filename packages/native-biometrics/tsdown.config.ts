import { readFileSync } from "node:fs";
import { defineConfig, type UserConfig } from "tsdown";

const packageVersion: string = (
  JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

// ESM + CommonJS + type declarations. Electron main processes are still often
// CommonJS, so both formats ship (PLAN.md §0.4). Declarations are generated
// from `isolatedDeclarations` without the TypeScript compiler API, which
// TypeScript 7 does not offer yet (decision 0015).
const main: UserConfig = {
  entry: {
    index: "src/index.ts",
    "electron/index": "src/electron/index.ts",
    testing: "src/testing.ts",
    // NodeRT drop-in (UserConsentVerifier), subpath native-biometrics/nodert.
    nodert: "src/nodert.ts",
    experimental: "src/experimental.ts",
    // Helper process for isolation "process" (spawned by path; CommonJS used).
    helper: "src/isolation/helper.ts",
    cli: "src/cli.ts",
  },
  format: ["esm", "cjs"],
  platform: "node",
  target: "node22",
  dts: true,
  // No source maps in the package: they embedded the full TypeScript source
  // and were 60 % of it (423 kB of 703 kB). The JavaScript is not minified,
  // so stack traces stay readable without them.
  sourcemap: false,
  clean: true,
  // Never bundle electron; it is provided by the host app at runtime.
  external: ["electron"],
  // import.meta.url in the CommonJS build (loader, helper path).
  shims: true,
  define: { __PACKAGE_VERSION__: JSON.stringify(packageVersion) },
};

// The preload runs in Electron's sandbox, where the only module is the
// `require` that Electron passes in, and `require` can load only "electron".
// So this entry is built on its own: one self-contained file per format, no
// shared chunks, and no require shim (the shim imports node:module and reads
// import.meta.url, both missing in a sandboxed preload).
const preload: UserConfig = {
  entry: { "electron/preload": "src/electron/preload.ts" },
  format: ["esm", "cjs"],
  platform: "neutral",
  target: "node22",
  dts: true,
  // No source maps in the package: they embedded the full TypeScript source
  // and were 60 % of it (423 kB of 703 kB). The JavaScript is not minified,
  // so stack traces stay readable without them.
  sourcemap: false,
  clean: false,
  external: ["electron"],
  shims: false,
  // .mjs/.cjs like the main build (neutral platform would default to .js).
  fixedExtension: true,
};

const config: UserConfig[] = defineConfig([main, preload]);

export default config;
