// Decision 0018 at the client level. The decision (per ARCHITECTURE.md §10) holds
// that Windows ignores cancel and keeps its Hello dialog open, so timeout and
// abort only mean "stopped waiting". These tests script a fake driver that
// behaves that way (the shipped mock honours cancel) and prove the CLIENT's
// policy only. They do not prove Windows behaviour or the native core's
// `prompt_still_open` detection: that needs a device (MANUAL-WINDOWS-CHECKLIST.md).
// Each test name carries the scenario IDs it covers (design/SCENARIOS.md: R5 abort,
// R6 timeout, W7 single flight, E4/E5 cancel is ignored and the reply arrives late).
import { describe, expect, it, vi } from "vitest";
import { Client } from "../../src/client.js";
import type { Driver, DriverVerify } from "../../src/driver.js";
import type { BiometricsLogEvent } from "../../src/options/validate.js";
import { normalizeConfig } from "../../src/options/validate.js";

/**
 * A driver whose OS dialog cannot be closed by the app. While a dialog is open,
 * a new `startVerify` answers `prompt_still_open` at once, as the native core does.
 */
class StickyDialogDriver implements Driver {
  cancels: number[] = [];
  starts = 0;
  #open: { resolve: (answer: DriverVerify) => void } | undefined;
  #nextId = 1;

  startVerify() {
    this.starts++;
    const id = this.#nextId++;
    if (this.#open !== undefined) {
      return {
        id,
        result: Promise.resolve<DriverVerify>({ ok: true, outcome: "prompt_still_open" }),
      };
    }
    const result = new Promise<DriverVerify>((resolve) => {
      this.#open = { resolve };
    });
    return { id, result };
  }

  /** Models decision 0018 (cancel is ignored): record the call, change nothing (E4). */
  cancel(id: number): void {
    this.cancels.push(id);
  }

  /** The user finally answers in the old dialog. */
  userAnswers(outcome: "verified" | "canceled"): void {
    const open = this.#open;
    this.#open = undefined;
    open?.resolve({ ok: true, outcome, owned: false });
  }

  get dialogOpen(): boolean {
    return this.#open !== undefined;
  }

  async availability() {
    return { ok: true as const, availability: "available" };
  }
  async info() {
    return { loaded: true };
  }
  async shutdown(): Promise<void> {}
}

function setup() {
  const driver = new StickyDialogDriver();
  const events: BiometricsLogEvent[] = [];
  const record = (event: BiometricsLogEvent) => events.push(event);
  const config = normalizeConfig({
    isolation: "none",
    logger: { debug: record, info: record, warn: record, error: record },
  });
  const client = new Client(config, () => driver);
  return { driver, client, events };
}

describe("cancel and timeout semantics (decision 0018)", () => {
  it("R6/E5: a late verified after a timeout is ignored and logged, never resolves twice", async () => {
    vi.useFakeTimers();
    try {
      const { driver, client, events } = setup();
      const pending = client.verify({ reason: "Unlock", timeoutMs: 100 });
      await vi.advanceTimersByTimeAsync(100);
      await expect(pending).resolves.toMatchObject({ ok: false, code: "timeout" });

      driver.userAnswers("verified");
      await vi.advanceTimersByTimeAsync(0);

      expect(events.filter((e) => e.event === "prompt.end")).toHaveLength(1);
      expect(events).toContainEqual({ event: "prompt.late_reply", code: "verified" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("R5/E5: a late verified after an abort is ignored and logged", async () => {
    const { driver, client, events } = setup();
    const controller = new AbortController();
    const pending = client.verify({ reason: "Unlock", signal: controller.signal });
    controller.abort();
    await expect(pending).resolves.toMatchObject({ ok: false, code: "aborted" });

    driver.userAnswers("verified");
    await Promise.resolve();
    await Promise.resolve();

    expect(events.filter((e) => e.event === "prompt.end")).toHaveLength(1);
    expect(events).toContainEqual({ event: "prompt.late_reply", code: "verified" });
  });

  it("E4: timeout and abort ask the driver to cancel exactly once, even though the dialog stays", async () => {
    vi.useFakeTimers();
    try {
      const { driver, client } = setup();
      const pending = client.verify({ reason: "Unlock", timeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(50);
      await pending;
      expect(driver.cancels).toHaveLength(1);
      expect(driver.dialogOpen).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("R6/W7: after a timeout the client is free, but the stale dialog yields prompt_still_open", async () => {
    vi.useFakeTimers();
    try {
      const { driver, client } = setup();
      const first = client.verify({ reason: "Unlock", timeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(50);
      await expect(first).resolves.toMatchObject({ ok: false, code: "timeout" });

      // Single flight is released (not already_in_progress); the driver reports the stale dialog.
      const second = await client.verify({ reason: "Unlock" });
      expect(second).toMatchObject({ ok: false, code: "prompt_still_open" });
      expect(driver.starts).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("E4: once the user closes the stale dialog, the next verify prompts normally", async () => {
    vi.useFakeTimers();
    try {
      const { driver, client } = setup();
      const first = client.verify({ reason: "Unlock", timeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(50);
      await first;

      driver.userAnswers("canceled");
      await vi.advanceTimersByTimeAsync(0);

      const next = client.verify({ reason: "Unlock" });
      expect(driver.dialogOpen).toBe(true);
      driver.userAnswers("verified");
      await expect(next).resolves.toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("R6: without timeoutMs the client never cancels on its own", async () => {
    vi.useFakeTimers();
    try {
      const { driver, client } = setup();
      let settled = false;
      const pending = client.verify({ reason: "Unlock" }).finally(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
      expect(settled).toBe(false);
      expect(driver.cancels).toHaveLength(0);

      driver.userAnswers("verified");
      await expect(pending).resolves.toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("the user's own Cancel resolves canceled, not timeout or aborted", async () => {
    const { driver, client } = setup();
    const pending = client.verify({ reason: "Unlock", timeoutMs: 60_000 });
    driver.userAnswers("canceled");
    await expect(pending).resolves.toMatchObject({ ok: false, code: "canceled" });
    expect(driver.cancels).toHaveLength(0);
  });
});
