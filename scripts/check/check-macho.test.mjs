import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALLOWED_LIBRARIES,
  checkMachO,
  parseLinkedLibraries,
  parseMinos,
  splitByArch,
} from "./check-macho.mjs";

const FILE = "npm/darwin-universal/native-biometrics.darwin-universal.node";
const OWN_ID =
  "/Users/runner/work/native-biometrics/target/release/deps/libnative_biometrics_node.dylib";
const GOOD_LIBS = [
  "/System/Library/Frameworks/LocalAuthentication.framework/Versions/A/LocalAuthentication",
  "/System/Library/Frameworks/Foundation.framework/Versions/C/Foundation",
  "/usr/lib/libobjc.A.dylib",
  "/usr/lib/libiconv.2.dylib",
  "/usr/lib/libSystem.B.dylib",
];

/** `otool -L` on a universal file, in the format Xcode prints. */
function otoolL(libs = GOOD_LIBS, archs = ["x86_64", "arm64"]) {
  return archs
    .flatMap((arch) => [
      `${FILE} (architecture ${arch}):`,
      `\t${OWN_ID} (compatibility version 0.0.0, current version 0.0.0)`,
      ...libs.map((lib) => `\t${lib} (compatibility version 1.0.0, current version 1.0.0)`),
    ])
    .join("\n");
}

function otoolD(archs = ["x86_64", "arm64"]) {
  return archs.flatMap((arch) => [`${FILE} (architecture ${arch}):`, OWN_ID]).join("\n");
}

/** `vtool -show-build` on a universal file. */
function vtool(minos = { x86_64: "11.0", arm64: "11.0" }) {
  return Object.entries(minos)
    .flatMap(([arch, version]) => [
      `${FILE} (architecture ${arch}):`,
      "Load command 9",
      "      cmd LC_BUILD_VERSION",
      "  cmdsize 32",
      " platform MACOS",
      `    minos ${version}`,
      "      sdk 26.0",
      "   ntools 1",
      "     tool LD",
      "  version 1221.4",
    ])
    .join("\n");
}

const good = () => ({ archs: "x86_64 arm64\n", linked: otoolL(), ids: otoolD(), build: vtool() });

test("a universal, minos 11.0 binary linking only the allowed libraries passes", () => {
  assert.deepEqual(checkMachO(good()), []);
});

test("every allowed library is accepted, and the binary's own install name is ignored", () => {
  const all = [...ALLOWED_LIBRARIES];
  assert.deepEqual(checkMachO({ ...good(), linked: otoolL(all) }), []);
});

test("a thin binary fails: the release must hold both slices", () => {
  const problems = checkMachO({ ...good(), archs: "arm64\n" });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /slices are \[arm64\], expected \[arm64, x86_64\]/);
});

test("a library outside the allow-list fails, per slice", () => {
  const extra = [...GOOD_LIBS, "/opt/homebrew/lib/libssl.3.dylib"];
  const problems = checkMachO({ ...good(), linked: otoolL(extra) });
  assert.deepEqual(problems, [
    "x86_64: /opt/homebrew/lib/libssl.3.dylib is not on the allow-list in scripts/check/check-macho.mjs",
    "arm64: /opt/homebrew/lib/libssl.3.dylib is not on the allow-list in scripts/check/check-macho.mjs",
  ]);
});

test("a slice built for a newer macOS fails (MACOSX_DEPLOYMENT_TARGET not set)", () => {
  const problems = checkMachO({ ...good(), build: vtool({ x86_64: "11.0", arm64: "26.0" }) });
  assert.deepEqual(problems, ["arm64: minos is 26.0, expected 11.0 (MACOSX_DEPLOYMENT_TARGET)"]);
});

test("empty tool output is a problem, never a silent pass", () => {
  const problems = checkMachO({ archs: "x86_64 arm64", linked: "", ids: "", build: "" });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /no libraries found/);
  assert.match(problems[1], /no build version found/);
});

test("parsers read a thin file too (header without an architecture)", () => {
  const thin = `${FILE}:\n\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)\n`;
  assert.deepEqual([...splitByArch(thin).keys()], [""]);
  assert.deepEqual(parseLinkedLibraries(thin).get(""), ["/usr/lib/libSystem.B.dylib"]);
  assert.equal(parseMinos(`${FILE}:\n platform MACOS\n    minos 11.0\n`).get(""), "11.0");
});

test("CRLF line endings parse the same", () => {
  const crlf = good();
  crlf.linked = crlf.linked.replaceAll("\n", "\r\n");
  crlf.build = crlf.build.replaceAll("\n", "\r\n");
  assert.deepEqual(checkMachO(crlf), []);
});
