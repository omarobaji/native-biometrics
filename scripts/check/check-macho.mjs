#!/usr/bin/env node
// Mach-O gate for the universal macOS binary (MAC-044, decision 0022).
//
// Checks the file the release ships, npm/darwin-universal/*.node:
//   - exactly two slices, x86_64 and arm64 (`lipo -archs`);
//   - every linked library is on the allow-list below (`otool -L`, minus the
//     binary's own install name from `otool -D`);
//   - every slice says minos 11.0 (`vtool -show-build`, LC_BUILD_VERSION).
// Parsing is pure and unit-tested on Linux with captured text; only running
// the tools needs a Mac.
//
//   node scripts/check/check-macho.mjs <file.node>
//
// Adding a library is a deliberate edit here and needs a reason in the PR.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Libraries the binary may link. Everything else fails the gate. */
export const ALLOWED_LIBRARIES = new Set([
  "/usr/lib/libSystem.B.dylib", // libc, libdispatch, blocks runtime (block2)
  "/usr/lib/libobjc.A.dylib", // Objective-C runtime (objc2)
  "/usr/lib/libiconv.2.dylib", // linked by Rust's libc crate on Apple targets
  "/System/Library/Frameworks/Foundation.framework/Versions/C/Foundation",
  "/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation",
  "/System/Library/Frameworks/LocalAuthentication.framework/Versions/A/LocalAuthentication",
]);

/** The slices the universal file must contain (decision 0022, D-M3). */
export const EXPECTED_ARCHS = ["arm64", "x86_64"];

/** Oldest macOS the binary may require (decision 0022). */
export const EXPECTED_MINOS = "11.0";

const ARCH_HEADER = /\(architecture (\S+)\):\s*$/;

/**
 * Splits tool output that has one section per slice ("<file> (architecture
 * x86_64):"). A thin file has a single header without an architecture; its
 * lines go under the key "".
 * @param {string} text
 * @returns {Map<string, string[]>} arch -> trimmed, non-empty lines
 */
export function splitByArch(text) {
  const sections = new Map();
  let current;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    const header = ARCH_HEADER.exec(line);
    if (header) {
      current = header[1];
      sections.set(current, []);
    } else if (current === undefined && line.endsWith(":")) {
      current = "";
      sections.set(current, []);
    } else if (current !== undefined) {
      sections.get(current).push(line);
    }
  }
  return sections;
}

/**
 * `otool -L`: the libraries each slice links, without version suffixes.
 * @param {string} text
 * @returns {Map<string, string[]>}
 */
export function parseLinkedLibraries(text) {
  const result = new Map();
  for (const [arch, lines] of splitByArch(text)) {
    result.set(
      arch,
      lines.map((line) => line.replace(/\s*\(compatibility version .*\)$/, "")),
    );
  }
  return result;
}

/**
 * `vtool -show-build` (or `otool -l`): the minos of each slice.
 * @param {string} text
 * @returns {Map<string, string | undefined>}
 */
export function parseMinos(text) {
  const result = new Map();
  for (const [arch, lines] of splitByArch(text)) {
    const minos = lines.map((line) => /^minos\s+(\S+)$/.exec(line)?.[1]).find(Boolean);
    result.set(arch, minos);
  }
  return result;
}

/**
 * @param {{ archs: string, linked: string, ids: string, build: string }} output
 *   `lipo -archs`, `otool -L`, `otool -D` and `vtool -show-build` output
 * @returns {string[]} problems, empty when the binary passes
 */
export function checkMachO({ archs, linked, ids, build }) {
  const problems = [];
  const found = archs.trim().split(/\s+/).filter(Boolean).sort();
  if (found.join(" ") !== EXPECTED_ARCHS.join(" ")) {
    problems.push(
      `slices are [${found.join(", ")}], expected [${EXPECTED_ARCHS.join(", ")}]: build with --universal`,
    );
  }

  const ownNames = new Set([...splitByArch(ids).values()].flat());
  const libraries = parseLinkedLibraries(linked);
  if (libraries.size === 0) {
    problems.push("no libraries found in the otool -L output: wrong input, or the format changed");
  }
  for (const [arch, names] of libraries) {
    for (const name of names) {
      if (ownNames.has(name)) continue;
      if (!ALLOWED_LIBRARIES.has(name)) {
        problems.push(
          `${arch || "binary"}: ${name} is not on the allow-list in scripts/check/check-macho.mjs`,
        );
      }
    }
  }

  const minos = parseMinos(build);
  if (minos.size === 0) {
    problems.push("no build version found in the vtool output: wrong input, or the format changed");
  }
  for (const [arch, version] of minos) {
    if (version !== EXPECTED_MINOS) {
      problems.push(
        `${arch || "binary"}: minos is ${version ?? "missing"}, expected ${EXPECTED_MINOS} (MACOSX_DEPLOYMENT_TARGET)`,
      );
    }
  }
  return problems;
}

function tool(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed: ${result.error?.message ?? result.stderr.trim()}`,
    );
  }
  return result.stdout;
}

function main(argv) {
  const file = argv[2];
  if (!file) {
    console.error("usage: node scripts/check/check-macho.mjs <file.node>");
    return 2;
  }
  if (process.platform !== "darwin") {
    console.error(
      "check-macho: needs lipo, otool and vtool from Xcode's Command Line Tools (macOS)",
    );
    return 2;
  }
  const output = {
    archs: tool("lipo", ["-archs", file]),
    linked: tool("otool", ["-L", file]),
    ids: tool("otool", ["-D", file]),
    build: tool("vtool", ["-show-build", file]),
  };
  console.log(output.linked.trim());
  const problems = checkMachO(output);
  for (const p of problems) console.error(`check-macho: ${p}`);
  if (problems.length === 0) {
    console.log(
      `check-macho: ${EXPECTED_ARCHS.join(" + ")}, minos ${EXPECTED_MINOS}, libraries on the allow-list`,
    );
  }
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
