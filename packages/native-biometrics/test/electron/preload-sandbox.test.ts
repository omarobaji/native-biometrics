// The built preload must run inside Electron's sandbox (Electron's default for
// preloads). There, the script gets a `require` that can load only "electron":
// no node:module, no import.meta, no relative files. A shim for any of these
// breaks every app at startup with an empty window (found on 2026-12-05 with
// examples/electron-unlock). Runs against `dist/`, so `npm run build:ts` first.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const distDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "electron");
const builds = [
  ["CommonJS", "preload.cjs"],
  ["ESM", "preload.mjs"],
] as const;

// Turns the ESM file into a script by dropping its final `export { ... };`.
// Anything else module-only (import statements, import.meta) is left in place
// and makes the run fail, which is the point.
function asScript(source: string): string {
  return source.replace(/^export\s*\{[^}]*\};?\s*$/m, "");
}

function runInSandbox(file: string) {
  const exposed: Record<string, unknown> = {};
  const fakeElectron = {
    contextBridge: {
      exposeInMainWorld: (key: string, api: unknown) => {
        exposed[key] = api;
      },
    },
    ipcRenderer: { invoke: async () => undefined },
  };
  const sandboxRequire = (id: string) => {
    if (id === "electron") return fakeElectron;
    throw new Error(`module not found: ${id}`);
  };
  const module = { exports: {} as Record<string, unknown> };
  const source = readFileSync(join(distDir, file), "utf8");
  const script = file.endsWith(".mjs")
    ? `${asScript(source)}\nexposeBiometrics({ key: "biometrics" });`
    : `${source}\nmodule.exports.exposeBiometrics({ key: "biometrics" });`;
  runInNewContext(script, {
    require: sandboxRequire,
    module,
    exports: module.exports,
    Proxy,
  });
  return exposed;
}

describe("built preload in Electron's sandbox", () => {
  it.each(builds)("%s build needs nothing but require('electron')", (_format, file) => {
    const source = readFileSync(join(distDir, file), "utf8");
    expect(source).not.toMatch(/node:module|createRequire|import\.meta/);
    expect(source).not.toMatch(/require\(["']\.{1,2}\//);
    expect(source).not.toMatch(/^import\s/m);
  });

  it.each(builds)("%s build exposes the bridge", (_format, file) => {
    const exposed = runInSandbox(file);
    expect(Object.keys(exposed)).toEqual(["biometrics"]);
    expect(Object.keys(exposed["biometrics"] as object).sort()).toEqual(
      ["cancel", "isAvailable", "verify"].sort(),
    );
  });
});
