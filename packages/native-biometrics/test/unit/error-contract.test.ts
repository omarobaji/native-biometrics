// TS2: the error contract holds in both directions and for every way the
// package builds an error. docs/ERRORS.md is the contract (see messages.test.ts
// for the message text); this file checks coverage, shape and anchors.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type HelperReason, type LoadReason, RESULT_CODES } from "../../src/codes.js";
import type { BiometricError } from "../../src/errors.js";
import {
  errorFor,
  errorFromJSON,
  helperError,
  invalidArgument,
  isSimpleCode,
  loadError,
  osError,
} from "../../src/make-error.js";
import { HELPER_MESSAGES, LOAD_MESSAGES, MESSAGES } from "../../src/messages/index.js";

const docs = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "docs", "ERRORS.md"),
  "utf8",
);

/** GitHub-style anchors of every heading in docs/ERRORS.md. */
function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  for (const match of markdown.matchAll(/^#{1,6} (.+)$/gm)) {
    const text = (match[1] ?? "").replaceAll("`", "");
    anchors.add(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, "")
        .trim()
        .replace(/\s/g, "-"),
    );
  }
  return anchors;
}

const anchors = headingAnchors(docs);

const readme = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "README.md"),
  "utf8",
);

/** Codes listed in README.md's "## Result codes" section (backticked snake_case words). */
function readmeCodes(markdown: string): string[] {
  const section = /^## Result codes\s*$([\s\S]*?)(?=^## )/m.exec(markdown)?.[1] ?? "";
  return [...section.matchAll(/`([a-z][a-z_]*)`/g)].map((m) => m[1] ?? "");
}
const troubleshooting = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
    "..",
    "docs",
    "TROUBLESHOOTING.md",
  ),
  "utf8",
);
const documentedCodes = new Set([...docs.matchAll(/^### `([a-z_]+)`$/gm)].map((m) => m[1]));

const FIELDS = ["name", "code", "message", "why", "fix", "docsUrl", "details"] as const;

/** One representative error per way the package builds one. */
function samples(): [string, BiometricError][] {
  const simple = Object.keys(MESSAGES).map(
    (code) =>
      [
        `errorFor(${code})`,
        errorFor(code as keyof typeof MESSAGES, {
          isolation: "none",
          values: { timeoutMs: 1, osMessage: "x", argumentMessage: "x" },
        }),
      ] as [string, BiometricError],
  );
  const load = (Object.keys(LOAD_MESSAGES) as LoadReason[]).map(
    (reason) => [`loadError(${reason})`, loadError(reason)] as [string, BiometricError],
  );
  const helper = (Object.keys(HELPER_MESSAGES) as HelperReason[]).map(
    (reason) =>
      [
        `helperError(${reason})`,
        helperError(reason, { values: { helperStartupTimeoutMs: 5000 } }),
      ] as [string, BiometricError],
  );
  return [
    ...simple,
    ...load,
    ...helper,
    ["osError(hresult)", osError(-2147024891, "Access is denied.", "none")],
    ["osError(no hresult)", osError(undefined, undefined, undefined)],
    ["invalidArgument", invalidArgument('"reason" must be a non-empty string.')],
    ["errorFromJSON", errorFromJSON(helperError("crashed").toJSON())],
  ];
}

describe("every code is documented, and every documented code exists", () => {
  it("code to docs: each result code has a `### code` section", () => {
    const missing = RESULT_CODES.filter((code) => !documentedCodes.has(code));
    expect(
      missing,
      `codes.ts has codes missing from docs/ERRORS.md: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("docs to code: each `### code` section is a real result code", () => {
    const known = new Set<string>(RESULT_CODES);
    const extra = [...documentedCodes].filter((code) => code !== undefined && !known.has(code));
    expect(
      extra,
      `docs/ERRORS.md documents codes missing from codes.ts: ${extra.join(", ")}`,
    ).toEqual([]);
  });

  it("README's result-code list names every code in codes.ts and nothing else (DOC8)", () => {
    const listed = readmeCodes(readme);
    expect(listed.length, "README.md has no '## Result codes' list").toBeGreaterThan(0);
    const known = new Set<string>(RESULT_CODES);
    const missing = RESULT_CODES.filter((code) => !listed.includes(code));
    const extra = listed.filter((code) => !known.has(code));
    expect(missing, `README.md "## Result codes" is missing: ${missing.join(", ")}`).toEqual([]);
    expect(extra, `README.md "## Result codes" lists unknown codes: ${extra.join(", ")}`).toEqual(
      [],
    );
  });

  it("docs/TROUBLESHOOTING.md has a `### code` section for every code and no others (DOC4)", () => {
    const sections = [...troubleshooting.matchAll(/^### `([a-z_]+)`$/gm)].map((m) => m[1] ?? "");
    const known = new Set<string>(RESULT_CODES);
    const missing = RESULT_CODES.filter((code) => !sections.includes(code));
    const extra = sections.filter((code) => !known.has(code));
    expect(missing, `TROUBLESHOOTING.md is missing: ${missing.join(", ")}`).toEqual([]);
    expect(extra, `TROUBLESHOOTING.md has unknown codes: ${extra.join(", ")}`).toEqual([]);
  });

  it("docs/ERRORS.md links to TROUBLESHOOTING.md, and its ERRORS.md anchors exist (DOC4)", () => {
    expect(docs).toContain("(TROUBLESHOOTING.md)");
    const own = headingAnchors(troubleshooting);
    for (const m of troubleshooting.matchAll(/\]\(ERRORS\.md#([^)]+)\)/g)) {
      expect(anchors.has(m[1] ?? ""), `ERRORS.md has no anchor #${m[1]}`).toBe(true);
    }
    for (const m of troubleshooting.matchAll(/\]\(#([^)]+)\)/g)) {
      expect(own.has(m[1] ?? ""), `TROUBLESHOOTING.md has no anchor #${m[1]}`).toBe(true);
    }
  });

  it("every code except `verified` has a message entry (simple, load or helper)", () => {
    for (const code of RESULT_CODES) {
      if (code === "verified") continue;
      const covered =
        code === "native_load_failed" || code === "helper_failed" || isSimpleCode(code);
      expect(covered, `${code} has no message entry`).toBe(true);
    }
  });

  it("each load and helper reason has a documented table row", () => {
    for (const reason of [...Object.keys(LOAD_MESSAGES), ...Object.keys(HELPER_MESSAGES)]) {
      expect(docs, `no table row for ${reason}`).toContain(`| \`${reason}\` |`);
    }
  });
});

describe("every way of building an error produces the full shape", () => {
  it.each(samples())("%s", (_name, error) => {
    const json = error.toJSON();
    for (const field of FIELDS) expect(json, `missing ${field}`).toHaveProperty(field);
    expect(json.name).toBe("BiometricError");
    expect(RESULT_CODES).toContain(json.code);
    for (const field of ["message", "why", "fix", "docsUrl"] as const) {
      expect(typeof json[field]).toBe("string");
      expect(json[field].trim().length, `${field} is empty`).toBeGreaterThan(0);
    }
    expect(typeof json.details.platform).toBe("string");
    expect(typeof json.details.arch).toBe("string");
    // No unfilled placeholder may reach a user (names that are filled in by callers are given above).
    expect(json.message).not.toMatch(/\{\w+\}/);
  });

  it("load and helper errors carry their reason in details", () => {
    for (const reason of Object.keys(LOAD_MESSAGES) as LoadReason[])
      expect(loadError(reason).details.loadReason).toBe(reason);
    for (const reason of Object.keys(HELPER_MESSAGES) as HelperReason[])
      expect(helperError(reason).details.helperReason).toBe(reason);
  });

  it("a code in a thrown error is `invalid_argument`", () => {
    expect(invalidArgument("x").code).toBe("invalid_argument");
  });
});

describe("docsUrl anchors exist in docs/ERRORS.md", () => {
  it.each(samples())("%s", (_name, error) => {
    const url = new URL(error.docsUrl);
    expect(url.pathname.endsWith("/docs/ERRORS.md")).toBe(true);
    expect(anchors.has(url.hash.slice(1)), `${error.docsUrl} has no heading`).toBe(true);
  });

  it("every code's anchor resolves, including the ones no sample builds", () => {
    for (const code of RESULT_CODES) {
      expect(anchors.has(code), `no heading for #${code}`).toBe(true);
    }
  });

  it("internal links in docs/ERRORS.md point at real headings", () => {
    const links = [...docs.matchAll(/\]\(#([a-z0-9_-]+)\)/g)].map((m) => m[1] ?? "");
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(anchors.has(link), `dead link #${link}`).toBe(true);
  });
});
