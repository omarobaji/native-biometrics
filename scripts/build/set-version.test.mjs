// node --test scripts/set-version.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  setCargoVersion,
  setCompatVersion,
  setLockVersion,
  setNpmLockVersion,
  setPackageVersion,
  setTemplateDependency,
  versionProblem,
} from "./set-version.mjs";

test("valid versions pass, invalid ones are explained", () => {
  for (const v of ["0.1.0", "0.1.0-beta.0", "1.2.3-rc.1", "10.0.0"])
    assert.equal(versionProblem(v), undefined, v);
  for (const v of ["v0.1.0", "0.1", "01.0.0", "0.1.0-", "0.1.0-beta..1", "0.1.0+build.1", ""]) {
    assert.ok(versionProblem(v), v);
  }
});

test("package.json: only the version changes, formatting is npm's", () => {
  const before = '{\n  "name": "x",\n  "version": "0.0.0",\n  "private": true\n}\n';
  assert.equal(
    setPackageVersion(before, "0.1.0"),
    '{\n  "name": "x",\n  "version": "0.1.0",\n  "private": true\n}\n',
  );
});

const toml = `[workspace]
members = ["crates/core"]

[workspace.package]
version = "0.0.0"
edition = "2024"

[workspace.dependencies]
native-biometrics-core = { path = "crates/core", version = "0.0.0" }
napi-build = "2.7"

[profile.release]
opt-level = "s"
`;

test("Cargo.toml: workspace version and the core path dependency, nothing else", () => {
  const out = setCargoVersion(toml, "0.1.0-beta.0");
  assert.match(out, /^\[workspace\.package\]\nversion = "0\.1\.0-beta\.0"$/m);
  assert.match(
    out,
    /native-biometrics-core = \{ path = "crates\/core", version = "0\.1\.0-beta\.0" \}/,
  );
  assert.match(out, /napi-build = "2\.7"/);
  assert.equal(out.split("0.1.0-beta.0").length - 1, 2);
});

test("Cargo.toml without the expected entries is an error, not a silent no-op", () => {
  assert.throws(() => setCargoVersion("[workspace]\n", "0.1.0"), /workspace\.package/);
  assert.throws(
    () => setCargoVersion('[workspace.package]\nversion = "0.0.0"\n', "0.1.0"),
    /native-biometrics-core/,
  );
});

test("Cargo.lock: both workspace crates, other packages untouched", () => {
  const lock = `[[package]]
name = "napi"
version = "0.0.0"

[[package]]
name = "native-biometrics-core"
version = "0.0.0"

[[package]]
name = "native-biometrics-node"
version = "0.0.0"
`;
  const out = setLockVersion(lock, "0.1.0");
  assert.match(out, /name = "napi"\nversion = "0\.0\.0"/);
  assert.match(out, /name = "native-biometrics-core"\nversion = "0\.1\.0"/);
  assert.match(out, /name = "native-biometrics-node"\nversion = "0\.1\.0"/);
  assert.throws(() => setLockVersion("", "0.1.0"), /native-biometrics-core/);
});

test("package-lock.json: the workspace entry only; the private root keeps its version", () => {
  const lock = {
    name: "native-biometrics-repo",
    version: "0.0.0",
    lockfileVersion: 3,
    packages: {
      "": { name: "native-biometrics-repo", version: "0.0.0" },
      "node_modules/native-biometrics": { resolved: "packages/native-biometrics", link: true },
      "packages/native-biometrics": { version: "0.0.0", license: "MIT" },
      "packages/nodert-compat": {
        version: "0.0.0",
        dependencies: { "native-biometrics": "0.0.0" },
      },
    },
  };
  const out = JSON.parse(setNpmLockVersion(JSON.stringify(lock, null, 2), "0.1.0"));
  assert.equal(out.packages["packages/native-biometrics"].version, "0.1.0");
  assert.equal(out.packages["packages/nodert-compat"].version, "0.1.0");
  assert.equal(out.packages["packages/nodert-compat"].dependencies["native-biometrics"], "0.1.0");
  assert.equal(out.packages[""].version, "0.0.0");
  assert.equal(out.version, "0.0.0");
  assert.throws(() => setNpmLockVersion('{"packages":{}}', "0.1.0"), /packages\/native-biometrics/);
});

test("nodert-compat package.json: version and the exact dependency move together", () => {
  const before = JSON.stringify({
    name: "@native-biometrics/nodert-compat",
    version: "0.0.0",
    dependencies: { "native-biometrics": "0.0.0" },
  });
  const out = JSON.parse(setCompatVersion(before, "0.1.0"));
  assert.equal(out.version, "0.1.0");
  assert.equal(out.dependencies["native-biometrics"], "0.1.0");
  assert.throws(() => setCompatVersion('{"version":"0.0.0"}', "0.1.0"), /no dependency/);
});

test("template package.json: the dependency becomes a caret range", () => {
  const before = JSON.stringify({ name: "tpl", dependencies: { "native-biometrics": "^0.1.0" } });
  const out = JSON.parse(setTemplateDependency(before, "0.2.0-beta.1"));
  assert.equal(out.dependencies["native-biometrics"], "^0.2.0-beta.1");
  assert.throws(() => setTemplateDependency('{"name":"x"}', "0.1.0"), /no dependency/);
});
