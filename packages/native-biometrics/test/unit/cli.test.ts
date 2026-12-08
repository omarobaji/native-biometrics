import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = join(root, "bin", "native-biometrics.cjs");
const built = existsSync(join(root, "dist", "cli.cjs"));

describe.skipIf(!built)("CLI verify --electron", () => {
  it("outside an Electron project: exit 2 and points to plain `verify`, nothing downloaded", () => {
    const cwd = mkdtempSync(join(tmpdir(), "nb-cli-"));
    try {
      const run = spawnSync(process.execPath, [bin, "verify", "--electron"], {
        cwd,
        encoding: "utf8",
        timeout: 30_000,
      });
      expect(run.status).toBe(2);
      expect(run.stdout).toContain("no Electron found");
      expect(run.stdout).toContain("npx native-biometrics verify");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("the Electron runner script ships next to the CLI", () => {
    expect(existsSync(join(root, "bin", "electron-demo.cjs"))).toBe(true);
  });
});
