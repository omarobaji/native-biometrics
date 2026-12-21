/**
 * native-biometrics/electron: the safe main-process IPC handler (W1, W2, W7–W9, W12, D17–D19).
 *
 * - Only `webContents` the app marks as trusted may call it.
 * - The calling window owns the dialog; a minimized window is restored first.
 * - A prompt is aborted when its window closes or leaves the page that asked, the
 *   app quits, the system suspends or the screen locks. The sender is checked
 *   again after the prompt, before `onVerified`.
 * - When the app quits, the client is shut down, which also ends prompts the
 *   main process started itself (auto-lock timers) and stops the helper cleanly.
 * - The renderer only receives `{ ok, code, message }`; full error details stay
 *   in the main process (`onFailed`).
 * - The renderer may only pass the options in `rendererOptions` (default `reason`
 *   and `timeoutMs`); security options come from the client's layers and from
 *   `resolveOptions`, and the client's locks apply to everything (decision 0022).
 *
 * Electron is required lazily inside the function, so importing this module in
 * plain Node never fails.
 */
import { createRequire } from "node:module";
import type { BiometricsClient, VerifyResult } from "../client.js";
import type { FailureCode, UnavailableReason } from "../codes.js";
import { BiometricError } from "../errors.js";
import { errorFor, invalidArgument } from "../make-error.js";
import type { VerifyOptions } from "../options/validate.js";
import { reasonTooLongMessage, refuseUnknownKeys } from "../options/validate.js";
import type { PowerEvents } from "../session.js";
import { CHANNEL_PREFIX, type RendererAvailability, type RendererVerifyResult } from "./shared.js";

export type { RendererAvailability, RendererVerifyResult } from "./shared.js";

// Minimal structural types, so this file compiles without Electron's typings.
export interface WebContentsLike {
  id: number;
  once(event: "destroyed", listener: () => void): void;
  /** Present on Electron's `webContents`; optional so that test doubles may leave it out. */
  on?(event: "did-start-navigation", listener: (details: NavigationLike) => void): unknown;
}
/** The part of Electron's `did-start-navigation` event that the helper reads. */
export interface NavigationLike {
  isMainFrame: boolean;
  /** A `#fragment` or `history.pushState()` change: the page stays. */
  isSameDocument: boolean;
}
/** The frame that sent an IPC message (Electron's `event.senderFrame`; null when it has already gone). */
export interface SenderFrameLike {
  url: string;
  parent: SenderFrameLike | null;
}
export interface IpcMainInvokeEventLike {
  sender: WebContentsLike;
  senderFrame?: SenderFrameLike | null;
}
export interface BrowserWindowLike {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  isVisible(): boolean;
  restore(): void;
  show(): void;
  once(event: "closed", listener: () => void): void;
  getNativeWindowHandle(): Buffer;
}
export interface ElectronMainLike {
  ipcMain: {
    handle(
      channel: string,
      listener: (event: IpcMainInvokeEventLike, ...args: unknown[]) => unknown,
    ): void;
    removeHandler(channel: string): void;
  };
  BrowserWindow: { fromWebContents(webContents: WebContentsLike): BrowserWindowLike | null };
  app: {
    on(event: "before-quit" | "will-quit", listener: () => void): void;
    removeListener(event: "before-quit" | "will-quit", listener: () => void): void;
  };
  powerMonitor: {
    on(event: "suspend" | "lock-screen", listener: () => void): void;
    removeListener(event: "suspend" | "lock-screen", listener: () => void): void;
  };
}

/** Options a renderer may pass to `verify()` through the bridge. */
export type RendererOption = "reason" | "timeoutMs";

/** What `resolveOptions` may set for a window: any verify option except the window and signal, which the handler owns. */
export type ResolvedIpcOptions = Omit<VerifyOptions, "window" | "signal">;

const RENDERER_OPTIONS: readonly RendererOption[] = ["reason", "timeoutMs"];
const IPC_KEYS: readonly (keyof RegisterBiometricsIpcOptions)[] = [
  "client",
  "isTrustedSender",
  "onVerified",
  "onFailed",
  "rendererOptions",
  "resolveOptions",
  "channelPrefix",
  "electron",
];

export interface RegisterBiometricsIpcOptions {
  /** The client to use (e.g. `biometrics`, or one created with `createBiometrics({ isolation: "process" })`). */
  client: BiometricsClient;
  /**
   * Return true only for your own windows' webContents. Calls from anything else are refused.
   * The second argument is the frame that sent the message (`event.senderFrame`; `undefined`
   * when Electron gives none): check `frame.parent === null` and its `url` when a trusted
   * window can embed other content. A function that throws counts as "not trusted".
   * Runs again after a successful prompt, so it must have no side effects.
   */
  isTrustedSender: (webContents: WebContentsLike, senderFrame?: SenderFrameLike) => boolean;
  /** Runs in the main process after a successful verification, before the renderer is answered. */
  onVerified?: (webContents: WebContentsLike) => void | Promise<void>;
  /** Receives every non-ok result with the full error (for your logs). */
  onFailed?: (result: Extract<VerifyResult, { ok: false }>, webContents: WebContentsLike) => void;
  /**
   * The only keys a renderer request may carry (default `["reason", "timeoutMs"]`).
   * Anything else is refused with `invalid_argument`. Pass `[]` to let the main
   * process decide everything (with `resolveOptions` or the client's `defaults`).
   */
  rendererOptions?: readonly RendererOption[];
  /**
   * Options for the window that asked, chosen in the main process (for example a
   * stricter policy for a settings window). Merged before the renderer's values;
   * the client's locks apply to both. A function that throws refuses the call
   * (`unknown`, fixed message), like `isTrustedSender` and `onVerified`.
   */
  resolveOptions?: (
    webContents: WebContentsLike,
    senderFrame?: SenderFrameLike,
  ) => ResolvedIpcOptions | undefined;
  /** Channel name prefix; must match `exposeBiometrics({ channelPrefix })`. Default `"native-biometrics"`. */
  channelPrefix?: string;
  /** Inject Electron (tests). Default: `require("electron")`. */
  electron?: ElectronMainLike;
}

/** Registers the IPC handlers. Returns a function that removes them. Throws only for invalid options. */
export function registerBiometricsIpc(options: RegisterBiometricsIpcOptions): () => void {
  if (typeof options !== "object" || options === null)
    throw invalidArgument("registerBiometricsIpc() needs an options object.");
  refuseUnknownKeys("registerBiometricsIpc()", options, IPC_KEYS);
  const { client, isTrustedSender, onVerified, onFailed, resolveOptions } = options;
  if (typeof client?.verify !== "function")
    throw invalidArgument('"client" must be a native-biometrics client.');
  if (typeof isTrustedSender !== "function") {
    throw invalidArgument(
      '"isTrustedSender" must be a function that returns true for your own webContents.',
    );
  }
  const allowedFromRenderer = checkRendererOptions(options.rendererOptions);
  if (resolveOptions !== undefined && typeof resolveOptions !== "function") {
    throw invalidArgument('"resolveOptions" must be a function that returns verify options.');
  }
  const prefix = options.channelPrefix ?? CHANNEL_PREFIX;
  const electron =
    options.electron ?? (createRequire(import.meta.url)("electron") as ElectronMainLike);
  const { ipcMain, BrowserWindow, app, powerMonitor } = electron;

  // The app's check runs on renderer-triggered calls: if it throws, the answer is "refused",
  // never a rejected invoke() carrying the error text to the renderer.
  const trusted = (event: IpcMainInvokeEventLike): boolean => {
    try {
      return isTrustedSender(event.sender, event.senderFrame ?? undefined) === true;
    } catch {
      return false;
    }
  };

  // The app's per-window options. A throw refuses the call (fail closed): the
  // app meant to choose a policy for this window and could not.
  const optionsFor = (event: IpcMainInvokeEventLike): ResolvedIpcOptions | "refused" => {
    if (resolveOptions === undefined) return {};
    try {
      return resolveOptions(event.sender, event.senderFrame ?? undefined) ?? {};
    } catch {
      return "refused";
    }
  };

  // One controller per webContents with a prompt open.
  const controllers = new Map<number, AbortController>();
  const abortAll = () => {
    for (const controller of controllers.values()) controller.abort();
  };

  // The end of a window or its page aborts the prompt it opened. Watched once per
  // webContents, not once per prompt, so listeners do not pile up on a window
  // that prompts many times.
  const watched = new WeakMap<WebContentsLike, WeakSet<BrowserWindowLike>>();
  const abortWhenGone = (sender: WebContentsLike, window: BrowserWindowLike | null) => {
    const abort = () => controllers.get(sender.id)?.abort();
    let windows = watched.get(sender);
    if (windows === undefined) {
      windows = new WeakSet();
      watched.set(sender, windows);
      sender.once("destroyed", abort);
      // The page that asked is going away: its unlock must not reach the next one.
      sender.on?.("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) abort();
      });
    }
    if (window !== null && !windows.has(window)) {
      windows.add(window);
      window.once("closed", abort);
    }
  };

  ipcMain.handle(`${prefix}:is-available`, async (event): Promise<RendererAvailability> => {
    if (!trusted(event))
      return { available: false, reason: "unknown", message: "Request refused." };
    const resolved = optionsFor(event);
    if (resolved === "refused") {
      return { available: false, reason: "unknown", message: RESOLVER_FAILED };
    }
    let result: Awaited<ReturnType<BiometricsClient["isAvailable"]>>;
    try {
      result = await client.isAvailable(
        resolved.allowDevicePassword === undefined
          ? undefined
          : { allowDevicePassword: resolved.allowDevicePassword },
      );
    } catch (error) {
      // A locked or invalid policy from resolveOptions: an app bug, answered, not thrown.
      return { available: false, reason: "unknown", message: invalidMessage(error) };
    }
    if (!result.available)
      return { available: false, reason: result.reason, message: result.error.message };
    return result.biometryType === undefined
      ? { available: true }
      : { available: true, biometryType: result.biometryType };
  });

  ipcMain.handle(`${prefix}:verify`, async (event, request): Promise<RendererVerifyResult> => {
    const sender = event.sender;
    if (!trusted(event)) {
      return { ok: false, code: "invalid_argument", message: "Request refused." };
    }
    // Renderer input is untrusted: validate here and answer instead of throwing.
    const input = (typeof request === "object" && request !== null ? request : {}) as Record<
      string,
      unknown
    >;
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined && !allowedFromRenderer.includes(key as RendererOption)) {
        return {
          ok: false,
          code: "invalid_argument",
          message: `Option "${key}" is not allowed from the renderer.`,
        };
      }
    }
    const reason = input["reason"];
    const timeoutMs = input["timeoutMs"];
    if (reason !== undefined) {
      if (typeof reason !== "string" || reason.trim() === "") {
        return {
          ok: false,
          code: "invalid_argument",
          message: '"reason" must be a non-empty string.',
        };
      }
      const tooLong = reasonTooLongMessage(reason);
      if (tooLong !== undefined) return { ok: false, code: "invalid_argument", message: tooLong };
    }
    if (
      timeoutMs !== undefined &&
      (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0)
    ) {
      return {
        ok: false,
        code: "invalid_argument",
        message: '"timeoutMs" must be a positive number.',
      };
    }
    const resolved = optionsFor(event);
    if (resolved === "refused") return { ok: false, code: "unknown", message: RESOLVER_FAILED };
    if (controllers.has(sender.id)) {
      return {
        ok: false,
        code: "already_in_progress",
        message: "A verification is already in progress.",
      };
    }

    const window = BrowserWindow.fromWebContents(sender);
    if (window !== null && !window.isDestroyed()) {
      // Restore with Electron's own API so its window state stays consistent (W2).
      if (window.isMinimized()) window.restore();
      else if (!window.isVisible()) window.show();
    }

    const controller = new AbortController();
    controllers.set(sender.id, controller);
    abortWhenGone(sender, window);

    let result: VerifyResult;
    try {
      result = await client.verify({
        ...resolved,
        ...(typeof reason === "string" ? { reason } : {}),
        ...(window === null || window.isDestroyed() ? {} : { window }),
        ...(typeof timeoutMs === "number" ? { timeoutMs } : {}),
        signal: controller.signal,
      });
    } catch (error) {
      // Invalid or locked options (from the renderer or resolveOptions): answered, never thrown.
      return { ok: false, code: "invalid_argument", message: invalidMessage(error) };
    } finally {
      controllers.delete(sender.id);
    }

    // The prompt can stay open for minutes. The sender must still be trusted now.
    if (result.ok && (controller.signal.aborted || !trusted(event))) {
      const error = errorFor("aborted", { isolation: client.isolation });
      result = { ok: false, code: "aborted", error };
    }
    if (result.ok) {
      try {
        await onVerified?.(sender);
      } catch {
        // The app's own step failed: fail closed, and keep its error text away from the renderer.
        return { ok: false, code: "unknown", message: "The unlock step failed in the app." };
      }
      return { ok: true };
    }
    try {
      onFailed?.(result, sender);
    } catch {
      // The app's handler failed; the renderer still gets an answer.
    }
    return { ok: false, code: result.code, message: result.error.message };
  });

  ipcMain.handle(`${prefix}:cancel`, async (event): Promise<void> => {
    if (!trusted(event)) return;
    controllers.get(event.sender.id)?.abort();
  });

  // "will-quit" comes after every window closed and after the app had its
  // chance to cancel the quit in "before-quit": now it is really quitting.
  const shutdownClient = () => {
    abortAll();
    void client.shutdown();
  };
  app.on("before-quit", abortAll);
  app.on("will-quit", shutdownClient);
  powerMonitor.on("suspend", abortAll);
  powerMonitor.on("lock-screen", abortAll);

  return () => {
    abortAll();
    for (const name of ["is-available", "verify", "cancel"])
      ipcMain.removeHandler(`${prefix}:${name}`);
    app.removeListener("before-quit", abortAll);
    app.removeListener("will-quit", shutdownClient);
    powerMonitor.removeListener("suspend", abortAll);
    powerMonitor.removeListener("lock-screen", abortAll);
  };
}

/** The part of Electron's `powerMonitor` that {@link electronPowerEvents} uses. */
export interface PowerMonitorLike {
  on(event: "suspend" | "lock-screen", listener: () => void): void;
  removeListener(event: "suspend" | "lock-screen", listener: () => void): void;
  /** Seconds since the last user input (Electron's `powerMonitor.getSystemIdleTime()`). */
  getSystemIdleTime(): number;
}

/**
 * Re-lock signals for `createUnlockSession()` from Electron's `powerMonitor`
 * (experimental, GR3): `lock-screen`, `suspend`, and idle time by polling
 * `getSystemIdleTime()`. Call it in the main process after the app is ready.
 * Pass `{ powerMonitor }` in tests.
 */
export function electronPowerEvents(
  options: { powerMonitor?: PowerMonitorLike; pollMs?: number } = {},
): PowerEvents {
  const monitor =
    options.powerMonitor ??
    (createRequire(import.meta.url)("electron") as { powerMonitor: PowerMonitorLike }).powerMonitor;
  const subscribe =
    (event: "suspend" | "lock-screen") =>
    (callback: () => void): (() => void) => {
      monitor.on(event, callback);
      return () => monitor.removeListener(event, callback);
    };
  return {
    onLock: subscribe("lock-screen"),
    onSuspend: subscribe("suspend"),
    onIdle(idleMs, callback) {
      // Fires once per idle stretch: it re-arms when the user is active again.
      let fired = false;
      const poll = options.pollMs ?? Math.min(5000, Math.max(250, Math.floor(idleMs / 4)));
      const timer = setInterval(() => {
        const idle = monitor.getSystemIdleTime() * 1000 >= idleMs;
        if (idle && !fired) callback();
        fired = idle;
      }, poll);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}

const RESOLVER_FAILED = "The app could not choose the options for this window.";

/** The message of an `invalid_argument` thrown by the client; anything else gets a fixed text. */
function invalidMessage(error: unknown): string {
  return error instanceof BiometricError && error.code === "invalid_argument"
    ? error.message
    : "The request could not be validated.";
}

function checkRendererOptions(value: unknown): readonly RendererOption[] {
  if (value === undefined) return RENDERER_OPTIONS;
  if (
    !Array.isArray(value) ||
    value.some((name) => !RENDERER_OPTIONS.includes(name as RendererOption))
  ) {
    throw invalidArgument(
      '"rendererOptions" must be an array of "reason" and/or "timeoutMs" (security options are set in the main process).',
    );
  }
  return value as RendererOption[];
}

/** True when the window is shown, not minimized and focused: safe to auto-prompt on launch (W6). */
export function isWindowReadyForPrompt(window: {
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
  isFocused(): boolean;
}): boolean {
  return !window.isDestroyed() && window.isVisible() && !window.isMinimized() && window.isFocused();
}

export type { FailureCode, UnavailableReason };
