// TS6 / X12 / X13: by default the logger never sees the `reason` text, user names
// or file paths; only documented fields are logged; the stderr sink is opt-in.
import { homedir, tmpdir, userInfo } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "../../src/client.js";
import { type HelperChannel, ProcessDriver } from "../../src/isolation/process-driver.js";
import type { ParentMessage } from "../../src/isolation/protocol.js";
import { SafeLogger } from "../../src/logger.js";
import type { BiometricsLogEvent } from "../../src/options/validate.js";
import { createMockBiometrics, type MockOutcome } from "../../src/testing.js";

const REASON = "SECRET-REASON-7f3a Unlock the vault for jane.doe";

function capture() {
  const events: { level: string; event: BiometricsLogEvent }[] = [];
  const make = (level: string) => (event: BiometricsLogEvent) => events.push({ level, event });
  return {
    events,
    logger: { debug: make("debug"), info: make("info"), warn: make("warn"), error: make("error") },
  };
}

/** Strings that must never appear in a log line (too-short names would match by accident). */
function forbidden(extraNames: readonly string[] = []): string[] {
  const names = [userInfo().username, process.env["USER"], process.env["USERNAME"], ...extraNames];
  const paths = [homedir(), tmpdir(), process.cwd(), process.execPath];
  return [REASON, "SECRET-REASON-7f3a", "jane.doe", ...names, ...paths].filter(
    (s): s is string => typeof s === "string" && s.length >= 4 && s !== "/tmp" && s !== "/",
  );
}

/**
 * `docsUrl` is a fixed, known-safe link (the repository URL), so it is left out of the text
 * that is searched. Otherwise a username that is a substring of the repository owner
 * (for example `obaji`) fails the test on that machine (TS9). Every other field is searched.
 */
function logText(events: { level: string; event: BiometricsLogEvent }[]): string {
  return JSON.stringify(events, (key, value: unknown) => (key === "docsUrl" ? undefined : value));
}

function expectClean(
  events: { level: string; event: BiometricsLogEvent }[],
  extraNames: readonly string[] = [],
): void {
  const text = logText(events);
  for (const needle of forbidden(extraNames))
    expect(text, `log contains ${needle}`).not.toContain(needle);
}

/** Documented top-level fields per event. A new field must be added here, and so reviewed. */
const DOCUMENTED_FIELDS: Record<string, readonly string[]> = {
  availability: ["available", "reason", "isolation", "error"],
  "prompt.start": ["owned", "timeoutMs", "ifWindowHidden", "isolation"],
  "prompt.end": ["code", "durationMs", "isolation"],
  "prompt.unowned": ["message"],
  "prompt.long_reason": ["length"],
  "prompt.late_reply": ["code"],
  "prompt.behind": ["message"],
  "prompt.owner_ignored": ["message"],
  "focus_assist.unavailable": ["message"],
  "helper.ready": ["durationMs", "isolation"],
  "helper.exit": ["code"],
  "helper.start_timeout": ["timeoutMs"],
  "helper.spawn_failed": ["message"],
  "helper.bad_message": ["problem"],
  "option.unsupported": ["option", "platform", "message"],
  "option.ignored": ["option", "platform"],
  shutdown: ["isolation"],
  reload: ["isolation"],
};

function expectDocumentedFields(events: { level: string; event: BiometricsLogEvent }[]): void {
  for (const { event } of events) {
    const allowed = DOCUMENTED_FIELDS[event.event];
    expect(allowed, `undocumented log event ${event.event}`).toBeDefined();
    for (const key of Object.keys(event)) {
      if (key === "event") continue;
      expect(allowed, `undocumented field ${event.event}.${key}`).toContain(key);
    }
  }
}

const outcomes: MockOutcome[] = [
  "verified",
  "canceled",
  "retries_exhausted",
  "device_busy",
  "not_configured",
  "disabled_by_policy",
  "device_not_present",
  "prompt_still_open",
  "window_unavailable",
  "unsupported_platform",
  "native_load_failed",
  "helper_failed",
  "unknown",
];

describe("default logging never carries personal data (X12)", () => {
  it.each(outcomes)("verify → %s", async (next) => {
    const { events, logger } = capture();
    const client = createMockBiometrics({ next, logger });
    await client.verify({ reason: REASON });
    expect(events.length).toBeGreaterThan(0);
    expectClean(events);
    expectDocumentedFields(events);
  });

  it("timeout, abort, long reason, ignored focusAssist and unowned prompts", async () => {
    const { events, logger } = capture();
    const client = createMockBiometrics({ delayMs: 5_000, logger });
    await client.verify({ reason: REASON, timeoutMs: 30 });
    const controller = new AbortController();
    const pending = client.verify({ reason: REASON, signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    await pending;
    client.setDelay(0);
    await client.verify({ reason: REASON + "x".repeat(180), focusAssist: true });
    await client.shutdown();
    const names = events.map((e) => e.event.event);
    expect(names).toEqual(
      expect.arrayContaining([
        "prompt.start",
        "prompt.end",
        "prompt.unowned",
        "prompt.long_reason",
        "focus_assist.unavailable",
        "shutdown",
      ]),
    );
    expectClean(events);
    expectDocumentedFields(events);
  });

  it.each(["available", "not_configured", "disabled_by_policy", "device_not_present"] as const)(
    "isAvailable → %s",
    async (availability) => {
      const { events, logger } = capture();
      await createMockBiometrics({ availability, logger }).isAvailable();
      expect(events.length).toBeGreaterThan(0);
      expectClean(events);
      expectDocumentedFields(events);
    },
  );

  it("process isolation: helper events and a crash mid-prompt", async () => {
    const { events, logger } = capture();
    const listeners = {
      message: [] as ((m: unknown) => void)[],
      exit: [] as ((c: number | null) => void)[],
    };
    const channel: HelperChannel = {
      send(message: ParentMessage) {
        // The helper legitimately receives the reason (it shows the dialog), then dies.
        expect(JSON.stringify(message)).toContain("SECRET-REASON-7f3a");
        setTimeout(() => callAll(listeners.exit, 3221225477), 5);
      },
      onMessage: (l) => listeners.message.push(l),
      onExit: (l) => listeners.exit.push(l),
      onSpawnError: () => {},
      kill: () => {},
    };
    setTimeout(() => callAll(listeners.message, { v: 1, type: "ready", payload: { pid: 1 } }), 5);
    const client = new Client(
      { isolation: "process", logger, helperStartupTimeoutMs: 1_000 },
      (c, l) => new ProcessDriver(c, l, () => channel, "/fake/helper.cjs"),
    );
    const result = await client.verify({ reason: REASON });
    expect(result).toMatchObject({ ok: false, code: "helper_failed" });
    expect(events.map((e) => e.event.event)).toEqual(
      expect.arrayContaining(["helper.ready", "helper.exit", "prompt.end"]),
    );
    expectClean(events);
    expectDocumentedFields(events);
  });
});

function callAll<T>(list: ((value: T) => void)[], value: T): void {
  for (const l of list) l(value);
}

describe("opt-in debug sink (X13)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("is silent by default: nothing reaches stderr without a logger or the variable", async () => {
    vi.stubEnv("NATIVE_BIOMETRICS_DEBUG", "");
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await createMockBiometrics().verify({ reason: REASON });
    expect(write).not.toHaveBeenCalled();
  });

  it("NATIVE_BIOMETRICS_DEBUG=1 writes structured lines to stderr, still without the reason", async () => {
    vi.stubEnv("NATIVE_BIOMETRICS_DEBUG", "1");
    const lines: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      lines.push(String(chunk));
      return true;
    });
    await createMockBiometrics().verify({ reason: REASON });
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines)
      expect(line).toMatch(/^\[native-biometrics\] (debug|info|warn|error) \{/);
    const text = lines.join("");
    expect(text).not.toContain("SECRET-REASON-7f3a");
    expect(text).not.toContain("jane.doe");
  });

  it("an app logger replaces the stderr sink even when the variable is set", async () => {
    vi.stubEnv("NATIVE_BIOMETRICS_DEBUG", "1");
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const { events, logger } = capture();
    await createMockBiometrics({ logger }).verify({ reason: REASON });
    expect(events.length).toBeGreaterThan(0);
    expect(write).not.toHaveBeenCalled();
  });

  it("only the exact value 1 enables it", () => {
    vi.stubEnv("NATIVE_BIOMETRICS_DEBUG", "true");
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    new SafeLogger(undefined).info({ event: "x" });
    expect(write).not.toHaveBeenCalled();
  });
});

describe("the username check ignores the fixed docsUrl (TS9)", () => {
  it("passes for a username that is part of the repository URL", async () => {
    const { events, logger } = capture();
    await createMockBiometrics({ availability: "not_configured", logger }).isAvailable();
    expect(JSON.stringify(events)).toContain("omarobaji");
    expect(() => expectClean(events, ["obaji"])).not.toThrow();
  });

  it("still fails when a username appears in another log field", () => {
    const events = [
      {
        level: "warn",
        event: { event: "prompt.unowned", message: "run by obaji" } as BiometricsLogEvent,
      },
    ];
    expect(() => expectClean(events, ["obaji"])).toThrow();
  });
});
