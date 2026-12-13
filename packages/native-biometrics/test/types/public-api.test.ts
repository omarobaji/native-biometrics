// TS4: locks the runtime names each public entry point exports. The type-level
// surface is locked in public-api.test-d.ts; the `exports` map in exports.test.ts.
import { describe, expect, it } from "vitest";
import * as electron from "../../src/electron/index.js";
import * as preload from "../../src/electron/preload.js";
import * as experimental from "../../src/experimental.js";
import * as main from "../../src/index.js";
import * as testing from "../../src/testing.js";

describe("public runtime exports", () => {
  it("native-biometrics", () => {
    expect(Object.keys(main).sort()).toEqual(
      [
        "BiometricError",
        "MAX_REASON_LENGTH",
        "PACKAGE_NAME",
        "RESULT_CODES",
        "biometrics",
        "createBiometrics",
        "createUnlockSession",
        "selfCheck",
      ].sort(),
    );
  });

  it("native-biometrics/electron", () => {
    expect(Object.keys(electron).sort()).toEqual(
      ["electronPowerEvents", "isWindowReadyForPrompt", "registerBiometricsIpc"].sort(),
    );
  });

  it("native-biometrics/electron/preload", () => {
    expect(Object.keys(preload).sort()).toEqual(["exposeBiometrics"]);
  });

  it("native-biometrics/testing", () => {
    expect(Object.keys(testing).sort()).toEqual(["createMockBiometrics", "createMockPowerEvents"]);
  });

  it("native-biometrics/experimental", () => {
    expect(Object.keys(experimental)).toEqual(["createProtectedKeys"]);
  });
});
