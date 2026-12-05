import { defineConfig, type ViteUserConfig } from "vitest/config";

const config: ViteUserConfig = defineConfig({
  define: { __PACKAGE_VERSION__: JSON.stringify("0.0.0-test") },
  test: {
    include: ["test/**/*.test.ts"],
    // Tests never touch the real OS prompt; they run on any OS (PLAN.md §19).
    environment: "node",
    passWithNoTests: false,
  },
});

export default config;
