// Guards the package shape from day one: every entry in the `exports` map
// builds, loads from both ESM and CommonJS, and has no import-time side effects
// (P1 in design/SCENARIOS.md). Runs against `dist/`, so `npm run build:ts` first.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pkg = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
  exports: Record<string, string | { import: { default: string }; require: { default: string } }>;
};

const codeEntries = Object.entries(pkg.exports).filter(
  (entry): entry is [string, { import: { default: string }; require: { default: string } }] =>
    typeof entry[1] !== "string",
);

describe("package exports", () => {
  it("lists the planned public entry points", () => {
    expect(Object.keys(pkg.exports).sort()).toEqual(
      [
        ".",
        "./electron",
        "./electron/preload",
        "./experimental",
        "./nodert",
        "./package.json",
        "./testing",
      ].sort(),
    );
  });

  it.each(codeEntries)("%s builds to ESM and CommonJS files", (_subpath, target) => {
    expect(existsSync(join(packageDir, target.import.default)), target.import.default).toBe(true);
    expect(existsSync(join(packageDir, target.require.default)), target.require.default).toBe(true);
  });

  it.each(codeEntries)("%s loads with import()", async (_subpath, target) => {
    await expect(
      import(pathToFileURL(join(packageDir, target.import.default)).href),
    ).resolves.toBeTypeOf("object");
  });

  it.each(codeEntries)("%s loads with require()", (_subpath, target) => {
    const require = createRequire(import.meta.url);
    expect(require(join(packageDir, target.require.default))).toBeTypeOf("object");
  });

  it("importing the main entry has no side effects (P1)", () => {
    // A fresh process, so no other test can have loaded anything first.
    // Importing must not print, throw or load a native binary.
    const script = `
      const before = new Set(Object.keys(require.cache));
      require(${JSON.stringify(join(packageDir, "dist/index.cjs"))});
      const loaded = Object.keys(require.cache).filter((k) => !before.has(k));
      if (loaded.some((k) => k.endsWith(".node"))) throw new Error("native binary loaded at import");
      process.stdout.write("ok");
    `;
    const output = execFileSync(process.execPath, ["-e", script], { encoding: "utf8" });
    expect(output).toBe("ok");
  });
});
