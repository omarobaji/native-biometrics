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
const config: UserConfig = defineConfig({
  entry: {
    index: "src/index.ts",
    "electron/index": "src/electron/index.ts",
    "electron/preload": "src/electron/preload.ts",
    testing: "src/testing.ts",
    // Helper process for isolation "process" (spawned by path; CommonJS used).
    helper: "src/isolation/helper.ts",
    cli: "src/cli.ts",
  },
  format: ["esm", "cjs"],
  platform: "node",
  target: "node22",
  dts: true,
  sourcemap: true,
  clean: true,
  // Never bundle electron; it is provided by the host app at runtime.
  external: ["electron"],
  // import.meta.url in the CommonJS build (loader, helper path).
  shims: true,
  define: { __PACKAGE_VERSION__: JSON.stringify(packageVersion) },
});

export default config;
