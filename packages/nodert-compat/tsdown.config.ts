import { defineConfig, type UserConfig } from "tsdown";

// ESM + CommonJS + declarations, like the main package. NodeRT was CommonJS, so
// `require("@native-biometrics/nodert-compat")` must keep working.
const config: UserConfig = defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm", "cjs"],
  platform: "node",
  target: "node22",
  dts: true,
  sourcemap: false,
  clean: true,
  external: ["native-biometrics"],
});

export default config;
