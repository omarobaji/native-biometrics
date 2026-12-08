// exposeBiometrics() from source with an injected Electron: channel names, what
// the renderer can and cannot send (W12, D17). The built file inside Electron's
// sandbox is covered by preload-sandbox.test.ts.
import { describe, expect, it } from "vitest";
import { exposeBiometrics } from "../../src/electron/preload.js";

function fakeElectron() {
  const invoked: { channel: string; args: unknown[] }[] = [];
  const exposed: Record<string, unknown> = {};
  return {
    invoked,
    exposed,
    electron: {
      contextBridge: {
        exposeInMainWorld: (key: string, api: unknown) => {
          exposed[key] = api;
        },
      },
      ipcRenderer: {
        invoke: async (channel: string, ...args: unknown[]) => {
          invoked.push({ channel, args });
          return { channel };
        },
      },
    },
  };
}

describe("exposeBiometrics", () => {
  it("exposes the bridge as window.biometrics by default", () => {
    const f = fakeElectron();
    const bridge = exposeBiometrics({ electron: f.electron });
    expect(f.exposed["biometrics"]).toBe(bridge);
    expect(Object.keys(bridge).sort()).toEqual(["cancel", "isAvailable", "verify"]);
  });

  it("uses the default channel prefix and forwards only reason and timeoutMs", async () => {
    const f = fakeElectron();
    const bridge = exposeBiometrics({ electron: f.electron });
    await bridge.isAvailable();
    await bridge.cancel();
    // Extra fields (a window handle, say) never cross the bridge.
    await bridge.verify({ reason: "Unlock", timeoutMs: 5, hwnd: 123 } as never);
    expect(f.invoked.map((c) => c.channel)).toEqual([
      "native-biometrics:is-available",
      "native-biometrics:cancel",
      "native-biometrics:verify",
    ]);
    expect(f.invoked[2]?.args).toEqual([{ reason: "Unlock", timeoutMs: 5 }]);
  });

  it("honours a custom key and channel prefix", async () => {
    const f = fakeElectron();
    exposeBiometrics({ electron: f.electron, key: "bio", channelPrefix: "app-bio" });
    const bridge = f.exposed["bio"] as ReturnType<typeof exposeBiometrics>;
    await bridge.isAvailable();
    expect(f.invoked[0]?.channel).toBe("app-bio:is-available");
  });

  it("verify() without options sends undefined fields instead of throwing", async () => {
    const f = fakeElectron();
    const bridge = exposeBiometrics({ electron: f.electron });
    await bridge.verify(undefined as never);
    expect(f.invoked[0]?.args).toEqual([{ reason: undefined, timeoutMs: undefined }]);
  });

  it("outside Electron, without an injected one, it explains what to do", () => {
    expect(() => exposeBiometrics()).toThrow(/could not require\("electron"\)/);
  });
});
