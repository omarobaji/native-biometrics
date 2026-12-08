import assert from "node:assert/strict";
import { test } from "node:test";
import { checkVersions } from "../check/check-versions.mjs";
import { injectBindings } from "./inject-bindings.mjs";

const B = (arch) => ({ name: `@native-biometrics/binding-${arch}`, version: "1.2.3" });

test("adds every binding at the exact main version, replacing stale entries", () => {
  const main = {
    name: "native-biometrics",
    version: "1.2.3",
    optionalDependencies: { "@native-biometrics/binding-old": "0.0.1", other: "^1" },
  };
  const bindings = [B("win32-x64-msvc"), B("win32-arm64-msvc")];
  const out = injectBindings(main, bindings);
  assert.deepEqual(out.optionalDependencies, {
    other: "^1",
    "@native-biometrics/binding-win32-arm64-msvc": "1.2.3",
    "@native-biometrics/binding-win32-x64-msvc": "1.2.3",
  });
  assert.equal(main.optionalDependencies["@native-biometrics/binding-old"], "0.0.1");
  const r = checkVersions({
    main: out,
    bindings,
    cargoVersion: "1.2.3",
    crates: {},
    release: true,
  });
  assert.deepEqual(r.problems, []);
});

test("the universal macOS binding is injected like the Windows ones (MAC-024)", () => {
  const bindings = [B("win32-x64-msvc"), B("darwin-universal")];
  const out = injectBindings({ name: "native-biometrics", version: "1.2.3" }, bindings);
  assert.equal(out.optionalDependencies["@native-biometrics/binding-darwin-universal"], "1.2.3");
  const r = checkVersions({
    main: out,
    bindings,
    cargoVersion: "1.2.3",
    crates: {},
    release: true,
  });
  assert.deepEqual(r.problems, []);
});
