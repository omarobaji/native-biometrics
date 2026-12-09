/**
 * native-biometrics/electron/preload: exposes a minimal bridge to the renderer (W12, D17).
 *
 * The renderer can ask for availability, request a verification and cancel it.
 * It cannot pass a window handle or reach the native module.
 *
 * Sandboxed preloads (Electron's default) can only `require("electron")`, so
 * bundle your preload script; this module has no other dependency.
 */
import { CHANNEL_PREFIX, type RendererAvailability, type RendererVerifyResult } from "./shared.js";

export type { ResultCode } from "../codes.js";
export type { RendererAvailability, RendererVerifyResult } from "./shared.js";

/** The object your renderer sees as `window[key]`. */
export interface BiometricsBridge {
  isAvailable(): Promise<RendererAvailability>;
  /** `reason` may be left out when the main process sets it (client `defaults` or `resolveOptions`). */
  verify(options?: { reason?: string; timeoutMs?: number }): Promise<RendererVerifyResult>;
  /** Stops waiting for an open prompt; the pending `verify()` resolves `aborted`. Windows may keep its dialog open. */
  cancel(): Promise<void>;
}

export interface ElectronPreloadLike {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: { invoke(channel: string, ...args: unknown[]): Promise<unknown> };
}

export interface ExposeBiometricsOptions {
  /** Property name on `window`. Default `"biometrics"`. */
  key?: string;
  /** Must match `registerBiometricsIpc({ channelPrefix })`. */
  channelPrefix?: string;
  /** Inject Electron (tests). */
  electron?: ElectronPreloadLike;
}

// No node:module and no import.meta here: a sandboxed preload gets only the
// `require` Electron passes in, and it can load only "electron".
function loadElectron(): ElectronPreloadLike {
  try {
    return require("electron") as ElectronPreloadLike;
  } catch (cause) {
    throw new Error(
      '[native-biometrics] exposeBiometrics(): could not require("electron"). Call it from an Electron preload script and bundle that script (esbuild, Vite, webpack), or pass { electron }.',
      { cause },
    );
  }
}

export function exposeBiometrics(options: ExposeBiometricsOptions = {}): BiometricsBridge {
  const prefix = options.channelPrefix ?? CHANNEL_PREFIX;
  const electron = options.electron ?? loadElectron();
  const { contextBridge, ipcRenderer } = electron;
  const bridge: BiometricsBridge = {
    isAvailable: () =>
      ipcRenderer.invoke(`${prefix}:is-available`) as Promise<RendererAvailability>,
    verify: (verifyOptions) =>
      ipcRenderer.invoke(`${prefix}:verify`, {
        reason: verifyOptions?.reason,
        timeoutMs: verifyOptions?.timeoutMs,
      }) as Promise<RendererVerifyResult>,
    cancel: () => ipcRenderer.invoke(`${prefix}:cancel`) as Promise<void>,
  };
  contextBridge.exposeInMainWorld(options.key ?? "biometrics", bridge);
  return bridge;
}
