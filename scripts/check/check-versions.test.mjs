import assert from "node:assert/strict";
import { test } from "node:test";
import { checkVersions, inheritsVersion, workspaceVersion } from "./check-versions.mjs";

const B = (arch, version = "1.2.3") => ({ name: `@native-biometrics/binding-${arch}`, version });
const good = () => ({
  main: { version: "1.2.3" },
  bindings: [B("win32-x64-msvc"), B("win32-arm64-msvc")],
  cargoVersion: "1.2.3",
  crates: { "crates/core": true, "crates/node": true },
});

test("everything in sync passes; absent optionalDependencies is only a note", () => {
  const r = checkVersions(good());
  assert.deepEqual(r.problems, []);
  assert.equal(r.notes.length, 1);
});

test("--release turns absent optionalDependencies into a failure", () => {
  const r = checkVersions({ ...good(), release: true });
  assert.match(r.problems.join("\n"), /no optionalDependencies/);
  const i = good();
  i.main.optionalDependencies = {
    "@native-biometrics/binding-win32-x64-msvc": "1.2.3",
    "@native-biometrics/binding-win32-arm64-msvc": "1.2.3",
  };
  assert.deepEqual(checkVersions({ ...i, release: true }).problems, []);
});

test("a drifting binding package fails", () => {
  const i = good();
  i.bindings[1] = B("win32-arm64-msvc", "1.2.4");
  assert.match(checkVersions(i).problems.join("\n"), /win32-arm64-msvc: version 1\.2\.4/);
});

test("a drifting Cargo workspace version, or a crate that does not inherit it, fails", () => {
  const a = good();
  a.cargoVersion = "9.9.9";
  assert.equal(checkVersions(a).problems.length, 1);
  const b = good();
  b.crates["crates/node"] = false;
  assert.match(checkVersions(b).problems[0], /crates\/node/);
  const c = good();
  c.cargoVersion = undefined;
  assert.match(checkVersions(c).problems[0], /not found/);
});

test("optionalDependencies must list every binding at the same version and nothing extra", () => {
  const i = good();
  i.main.optionalDependencies = { "@native-biometrics/binding-win32-x64-msvc": "1.2.3" };
  assert.match(
    checkVersions(i).problems.join("\n"),
    /missing @native-biometrics\/binding-win32-arm64-msvc/,
  );
  i.main.optionalDependencies["@native-biometrics/binding-win32-arm64-msvc"] = "^1.2.3";
  i.main.optionalDependencies["@native-biometrics/binding-linux-x64"] = "1.2.3";
  const text = checkVersions(i).problems.join("\n");
  assert.match(text, /arm64-msvc is \^1\.2\.3, expected 1\.2\.3/);
  assert.match(text, /binding-linux-x64, which is not a package in npm/);
});

test("Cargo.toml parsing", () => {
  assert.equal(
    workspaceVersion(
      '[workspace]\nmembers=[]\n\n[workspace.package]\nversion = "0.0.0"\nedition = "2024"\n',
    ),
    "0.0.0",
  );
  assert.equal(workspaceVersion('[package]\nversion = "5.0.0"\n'), undefined);
  assert.equal(inheritsVersion("[package]\nversion.workspace = true\n"), true);
  assert.equal(inheritsVersion('[package]\nversion = "0.0.0"\n'), false);
});

test("a drifting darwin-universal package fails like any binding (MAC-024)", () => {
  const i = good();
  i.bindings.push(B("darwin-universal", "1.2.2"));
  assert.match(checkVersions(i).problems.join("\n"), /binding-darwin-universal/);
  i.bindings[2] = B("darwin-universal");
  assert.deepEqual(checkVersions(i).problems, []);
});

test("nodert-compat: same version and an exact dependency on the main package", () => {
  const compat = (version, dep) => ({
    name: "@native-biometrics/nodert-compat",
    version,
    dependencies: { "native-biometrics": dep },
  });
  const base = { ...good(), main: { name: "native-biometrics", version: "1.2.3" } };
  assert.deepEqual(checkVersions({ ...base, compat: compat("1.2.3", "1.2.3") }).problems, []);
  assert.match(
    checkVersions({ ...base, compat: compat("1.2.4", "1.2.3") }).problems.join("\n"),
    /nodert-compat: version 1\.2\.4/,
  );
  assert.match(
    checkVersions({ ...base, compat: compat("1.2.3", "^1.2.3") }).problems.join("\n"),
    /depends on native-biometrics \^1\.2\.3, expected exactly 1\.2\.3/,
  );
});

test("templates: the dependency must be a caret range on the current version", () => {
  const tpl = (dep) => ({ name: "tpl", dependencies: { "native-biometrics": dep } });
  const base = { ...good(), main: { name: "native-biometrics", version: "1.2.3" } };
  assert.deepEqual(checkVersions({ ...base, templates: [tpl("^1.2.3")] }).problems, []);
  assert.match(
    checkVersions({ ...base, templates: [tpl("^1.2.2")] }).problems.join("\n"),
    /tpl: depends on native-biometrics \^1\.2\.2, expected \^1\.2\.3/,
  );
});
