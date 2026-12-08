// docs/ERRORS.md is the contract: "if the code and this file disagree, this file
// wins". This test fails when a code or a message drifts between the two.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RESULT_CODES } from "../../src/codes.js";
import { type BiometricError, formatHresult } from "../../src/errors.js";
import { errorFor, helperError, loadError, osError } from "../../src/make-error.js";
import {
  DARWIN_MESSAGES,
  HELPER_MESSAGES,
  LOAD_MESSAGES,
  MESSAGES,
  type MessageEntry,
  messagesFor,
  type SimpleCode,
  TOUCH_ID_SETTINGS_URL,
  UNSUPPORTED_OPTION_MESSAGES,
} from "../../src/messages/index.js";

const docs = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "docs", "ERRORS.md"),
  "utf8",
);
const plain = (text: string) => text.replaceAll("`", "").trim();

/**
 * Compares why/fix text across code and docs: backticks are formatting only,
 * a Markdown link counts as its target, and `docs/` is the repo-relative prefix
 * the code uses where ERRORS.md (itself in docs/) links to a sibling file.
 */
const prose = (text: string) =>
  plain(text.replace(/\[[^\]]+\]\(([^)]+)\)/g, "$1").replaceAll("docs/", ""));

/** `### \`code\`` headings, in order. */
const documentedCodes = [...docs.matchAll(/^### `([a-z_]+)`$/gm)].map((m) => m[1]);

/** `- **Message:** ...` under each heading. */
function documentedMessage(code: string): string | undefined {
  const section = docs.split(/^### /m).find((s) => s.startsWith(`\`${code}\``));
  const line = section?.split("\n").find((l) => l.startsWith("- **Message:**"));
  return line === undefined ? undefined : plain(line.replace("- **Message:**", ""));
}

/** `- **Why:** ...` / `- **Fix:** ...` under each heading. */
function documentedField(code: string, field: "Why" | "Fix"): string | undefined {
  const section = docs.split(/^### /m).find((s) => s.startsWith(`\`${code}\``));
  const line = section?.split("\n").find((l) => l.startsWith(`- **${field}:**`));
  return line === undefined ? undefined : prose(line.replace(`- **${field}:**`, ""));
}

/** Column 3 (Why) or 4 (Fix) of a load/helper table row. */
function tableField(reason: string, field: "Why" | "Fix"): string | undefined {
  const row = docs.split("\n").find((l) => l.startsWith(`| \`${reason}\` |`));
  return row === undefined ? undefined : prose(row.split("|")[field === "Why" ? 3 : 4] ?? "");
}

/** Rows `| \`reason\` | Message | ...` of the load/helper tables. */
function tableMessage(reason: string): string | undefined {
  const row = docs.split("\n").find((l) => l.startsWith(`| \`${reason}\` |`));
  return row === undefined ? undefined : plain(row.split("|")[2] ?? "");
}

describe("message catalogue vs docs/ERRORS.md", () => {
  it("documents exactly the codes the package has, in the same order", () => {
    expect(documentedCodes).toEqual([...RESULT_CODES]);
  });

  it.each(Object.entries(MESSAGES).filter(([code]) => code !== "invalid_argument"))(
    "%s: message matches the docs",
    (code, entry) => {
      expect(plain(entry.message)).toBe(documentedMessage(code));
    },
  );

  it.each(Object.entries(LOAD_MESSAGES))(
    "native_load_failed/%s: message matches the docs table",
    (reason, entry) => {
      expect(entry.message).toBe(tableMessage(reason));
    },
  );

  it.each(Object.entries(UNSUPPORTED_OPTION_MESSAGES))(
    "unsupported_platform/%s: message matches the docs table",
    (option, entry) => {
      expect(entry.message).toBe(tableMessage(option));
    },
  );

  it.each(Object.entries(HELPER_MESSAGES))(
    "helper_failed/%s: message matches the docs table",
    (reason, entry) => {
      expect(entry.message).toBe(tableMessage(reason));
    },
  );

  it.each(Object.entries(MESSAGES))("%s: why and fix match the docs", (code, entry) => {
    expect(prose(entry.why)).toBe(documentedField(code, "Why"));
    expect(prose(entry.fix)).toBe(documentedField(code, "Fix"));
  });

  it.each([
    ...Object.entries(LOAD_MESSAGES),
    ...Object.entries(HELPER_MESSAGES),
    ...Object.entries(UNSUPPORTED_OPTION_MESSAGES),
  ])("%s: why and fix match the docs table", (reason, entry) => {
    expect(prose(entry.why)).toBe(tableField(reason, "Why"));
    expect(prose(entry.fix)).toBe(tableField(reason, "Fix"));
  });

  it.each([
    ...Object.values(MESSAGES),
    ...Object.values(LOAD_MESSAGES),
    ...Object.values(HELPER_MESSAGES),
    ...Object.values(UNSUPPORTED_OPTION_MESSAGES),
  ])("every entry has a non-empty why and fix (Rule 1): %s", (entry) => {
    expect(entry.why.length).toBeGreaterThan(10);
    expect(entry.fix.length).toBeGreaterThan(10);
  });
});

describe("BiometricError", () => {
  it("prints the fixed layout from docs/ERRORS.md#message-format", () => {
    const error = loadError("binary_not_found", {
      values: { installCommand: "npm install @native-biometrics/binding-win32-arm64-msvc" },
      details: {
        pathsTried: ["C:\\app\\node_modules\\@native-biometrics\\binding-win32-arm64-msvc"],
      },
    });
    const lines = error.toString().split("\n");
    expect(lines[0]).toMatch(
      /^\[native-biometrics\] native_load_failed: The native binary for \S+-\S+ could not be found\.$/,
    );
    expect(lines[1]).toMatch(/^ {2}Why: {5}\S/);
    expect(lines[2]).toMatch(/^ {2}Fix: {5}Reinstall without --omit=optional/);
    expect(lines[3]).toMatch(/^ {2}Details: loadReason=binary_not_found platform=\S+ arch=\S+$/);
    expect(lines[4]).toBe(
      "           pathsTried=C:\\app\\node_modules\\@native-biometrics\\binding-win32-arm64-msvc",
    );
    expect(lines[5]).toBe(
      "  Docs:    https://github.com/omarobaji/native-biometrics/blob/main/docs/ERRORS.md#native_load_failed",
    );
  });

  it("toJSON keeps every field and survives a JSON round trip", () => {
    const error = helperError("start_timeout", { values: { helperStartupTimeoutMs: 5000 } });
    const json = JSON.parse(JSON.stringify(error)) as ReturnType<BiometricError["toJSON"]>;
    expect(json).toMatchObject({
      name: "BiometricError",
      code: "helper_failed",
      message: "The biometrics helper did not start within 5000 ms.",
      details: { helperReason: "start_timeout", isolation: "process" },
    });
    expect(error).toBeInstanceOf(Error);
  });

  it("keeps the raw HRESULT as hex and the OS message (principle 3)", () => {
    const error = osError(-2147024891, "Access is denied.", "none");
    expect(error.code).toBe("unknown");
    expect(error.message).toBe("The OS reported an unexpected error: Access is denied..");
    expect(error.details.hresult).toBe("0x80070005");
    expect(error.details.osMessage).toBe("Access is denied.");
    expect(formatHresult(0)).toBe("0x00000000");
  });

  it("fills the timeout placeholder", () => {
    expect(errorFor("timeout", { values: { timeoutMs: 30000 } }).message).toBe(
      "No answer within 30000 ms; stopped waiting.",
    );
  });
});

describe("messagesFor (per-platform catalogue, decision 0023)", () => {
  it("is the common catalogue on Windows while win32.ts has no overrides", () => {
    expect(messagesFor("win32")).toEqual(MESSAGES);
  });

  it("is the common catalogue on a platform without overrides", () => {
    expect(messagesFor("linux")).toBe(MESSAGES);
  });

  it("macOS: common entries with the darwin fields merged in", () => {
    const darwin = messagesFor("darwin");
    for (const [code, entry] of Object.entries(MESSAGES) as [SimpleCode, MessageEntry][]) {
      expect(darwin[code]).toEqual({ ...entry, ...DARWIN_MESSAGES[code] });
    }
    expect(darwin.not_configured.fix).toContain(TOUCH_ID_SETTINGS_URL);
    expect(darwin.prompt_still_open).toEqual(MESSAGES.prompt_still_open);
  });

  it.each(
    Object.entries(DARWIN_MESSAGES).flatMap(([code, entry]) =>
      Object.entries(entry ?? {}).map(([field, text]) => [code, field, text] as const),
    ),
  )("%s: the macOS %s matches the docs (macOS) line", (code, field, text) => {
    const label = { message: "Message", why: "Why", fix: "Fix" }[field as keyof MessageEntry];
    const section = docs.split(/^### /m).find((s) => s.startsWith(`\`${code}\``));
    const line = section?.split("\n").find((l) => l.startsWith(`- **${label} (macOS):**`));
    expect(line, `docs/ERRORS.md has no "${label} (macOS)" line for ${code}`).toBeDefined();
    expect(prose(line?.replace(`- **${label} (macOS):**`, "") ?? "")).toBe(prose(text));
  });

  it("every (macOS) line in the docs has a darwin override", () => {
    for (const section of docs.split(/^### /m)) {
      const code = /^`([a-z_]+)`/.exec(section)?.[1];
      for (const line of section.split("\n")) {
        const label = /^- \*\*(Message|Why|Fix) \(macOS\):\*\*/.exec(line)?.[1];
        if (code === undefined || label === undefined) continue;
        const field = label.toLowerCase() as keyof MessageEntry;
        expect(DARWIN_MESSAGES[code as SimpleCode]?.[field], `${code}.${field}`).toBeDefined();
      }
    }
  });
});
