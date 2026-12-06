import { defineConfig, type ViteUserConfig } from "vitest/config";

const config: ViteUserConfig = defineConfig({
  define: { __PACKAGE_VERSION__: JSON.stringify("0.0.0-test") },
  test: {
    include: ["test/**/*.test.ts"],
    // Tests never touch the real OS prompt; they run on any OS (PLAN.md §19).
    environment: "node",
    passWithNoTests: false,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The CLI is a thin wrapper over the client; testing.ts is test infrastructure.
      // native.d.ts holds only declarations.
      exclude: ["src/cli.ts", "src/testing.ts", "src/**/*.d.ts"],
      reporter: ["text-summary", "text", "lcov", "json-summary"],
      reportsDirectory: "coverage",
      thresholds: { lines: 90, branches: 85 },
    },
  },
});

export default config;
