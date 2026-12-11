import { defineConfig, type ViteUserConfig } from "vitest/config";

const config: ViteUserConfig = defineConfig({
  define: { __PACKAGE_VERSION__: JSON.stringify("0.0.0-test") },
  test: {
    include: ["test/**/*.test.ts"],
    // Tests never touch the real OS prompt; they run on any OS (PLAN.md §19).
    environment: "node",
    passWithNoTests: false,
    // On CI also write a JUnit report; the workflow uploads it when a test fails (CI2).
    reporters: process.env["CI"] === undefined ? ["default"] : ["default", "junit"],
    outputFile: { junit: "test-results/junit.xml" },
    // Type-level tests (*.test-d.ts) lock the public TypeScript surface (TS4).
    typecheck: { enabled: true, include: ["test/**/*.test-d.ts"] },
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The CLI is a thin wrapper over the client; testing.ts is test infrastructure.
      // native.d.ts holds only declarations. isolation/helper.ts is a 5-line entry
      // that wires the real process objects into helper-core.ts (fully tested in
      // helper.test.ts); it only runs inside the spawned helper process, which v8
      // coverage cannot see, and process.test.ts exercises it end to end.
      exclude: ["src/cli.ts", "src/testing.ts", "src/**/*.d.ts", "src/isolation/helper.ts"],
      reporter: ["text-summary", "text", "lcov", "json-summary"],
      reportsDirectory: "coverage",
      thresholds: { lines: 90, branches: 85 },
    },
  },
});

export default config;
