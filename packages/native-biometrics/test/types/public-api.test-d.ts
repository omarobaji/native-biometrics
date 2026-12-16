// TS4: locks the exported TypeScript surface. These are type-level tests: they
// run under `vitest` typecheck mode (part of `npm test`), so changing a public
// type in a way an app could notice fails here and needs a deliberate edit.
// Runtime export names are locked in public-api.test.ts.
import { describe, expectTypeOf, it } from "vitest";
import type { RegisterBiometricsIpcOptions } from "../../src/electron/index.js";
import { registerBiometricsIpc } from "../../src/electron/index.js";
import type {
  BiometricsBridge,
  ExposeBiometricsOptions,
  RendererAvailability,
  RendererVerifyResult,
} from "../../src/electron/preload.js";
import { exposeBiometrics } from "../../src/electron/preload.js";
import type {
  Availability,
  AvailabilityOptions,
  BiometricErrorDetails,
  BiometricErrorJSON,
  BiometricsClient,
  BiometricsConfig,
  BiometricsLogEvent,
  BiometricsLogger,
  BiometryType,
  ClientOptions,
  FailureCode,
  HelperReason,
  IfWindowHidden,
  Isolation,
  LoadReason,
  LockableOption,
  PlatformDefaults,
  Reason,
  ResultCode,
  SelfCheckReport,
  SubReason,
  UnavailableReason,
  UnsupportedOption,
  UnsupportedOptionPolicy,
  VerifyDefaults,
  VerifyOptions,
  VerifyResult,
  WindowLike,
} from "../../src/index.js";
import {
  BiometricError,
  biometrics,
  createBiometrics,
  RESULT_CODES,
  selfCheck,
} from "../../src/index.js";
import type {
  MacMockName,
  MockBiometricsClient,
  MockOptions,
  MockOutcome,
} from "../../src/testing.js";
import { createMockBiometrics } from "../../src/testing.js";

describe("result codes", () => {
  it("ResultCode is exactly the documented union", () => {
    expectTypeOf<ResultCode>().toEqualTypeOf<
      | "verified"
      | "canceled"
      | "retries_exhausted"
      | "device_busy"
      | "not_configured"
      | "disabled_by_policy"
      | "device_not_present"
      | "unsupported_platform"
      | "timeout"
      | "aborted"
      | "already_in_progress"
      | "prompt_still_open"
      | "window_unavailable"
      | "key_not_found"
      | "key_already_exists"
      | "native_load_failed"
      | "helper_failed"
      | "unknown"
      | "invalid_argument"
    >();
  });

  it("RESULT_CODES is a readonly tuple of ResultCode", () => {
    expectTypeOf(RESULT_CODES).toExtend<readonly ResultCode[]>();
    expectTypeOf<(typeof RESULT_CODES)[number]>().toEqualTypeOf<ResultCode>();
  });

  it("FailureCode drops `verified` and the thrown `invalid_argument`", () => {
    expectTypeOf<FailureCode>().toEqualTypeOf<
      Exclude<ResultCode, "verified" | "invalid_argument" | "key_not_found" | "key_already_exists">
    >();
    expectTypeOf<"verified">().not.toExtend<FailureCode>();
    expectTypeOf<"invalid_argument">().not.toExtend<FailureCode>();
  });

  it("UnavailableReason is the documented subset", () => {
    expectTypeOf<UnavailableReason>().toEqualTypeOf<
      | "not_configured"
      | "disabled_by_policy"
      | "device_not_present"
      | "device_busy"
      | "retries_exhausted"
      | "unsupported_platform"
      | "native_load_failed"
      | "helper_failed"
      | "timeout"
      | "unknown"
    >();
  });

  it("reason enums", () => {
    expectTypeOf<LoadReason>().toEqualTypeOf<
      | "binary_not_found"
      | "binary_in_asar"
      | "wrong_arch"
      | "load_blocked"
      | "signature_rejected"
      | "other"
    >();
    expectTypeOf<SubReason>().toEqualTypeOf<
      "no_fingerprints" | "no_password" | "keyboard_not_paired" | "keyboard_disconnected" | "no_ui"
    >();
    expectTypeOf<BiometryType>().toEqualTypeOf<"touch_id" | "windows_hello" | "none">();
    expectTypeOf<HelperReason>().toEqualTypeOf<
      "start_timeout" | "crashed" | "spawn_failed" | "unresponsive"
    >();
    expectTypeOf<Isolation>().toEqualTypeOf<"none" | "worker" | "process">();
    expectTypeOf<IfWindowHidden>().toEqualTypeOf<"restore" | "fail" | "unowned">();
  });
});

describe("result unions", () => {
  it("VerifyResult narrows on `ok`", () => {
    expectTypeOf<VerifyResult>().toEqualTypeOf<
      { ok: true } | { ok: false; code: FailureCode; error: BiometricError }
    >();
    expectTypeOf<Extract<VerifyResult, { ok: false }>["code"]>().toEqualTypeOf<FailureCode>();
  });

  it("Availability narrows on `available`", () => {
    expectTypeOf<Availability>().toEqualTypeOf<
      | {
          available: true;
          platform: NodeJS.Platform;
          biometryType?: BiometryType;
          biometricsOnly?: boolean;
        }
      | { available: false; reason: UnavailableReason; error: BiometricError }
    >();
  });
});

describe("error shape", () => {
  it("BiometricError has the documented fields", () => {
    expectTypeOf<BiometricError>().toExtend<Error>();
    expectTypeOf<BiometricError["code"]>().toEqualTypeOf<ResultCode>();
    expectTypeOf<BiometricError["message"]>().toEqualTypeOf<string>();
    expectTypeOf<BiometricError["why"]>().toEqualTypeOf<string>();
    expectTypeOf<BiometricError["fix"]>().toEqualTypeOf<string>();
    expectTypeOf<BiometricError["docsUrl"]>().toEqualTypeOf<string>();
    expectTypeOf<BiometricError["details"]>().toEqualTypeOf<BiometricErrorDetails>();
    expectTypeOf<BiometricError["name"]>().toEqualTypeOf<"BiometricError">();
    expectTypeOf<BiometricError["toJSON"]>().returns.toEqualTypeOf<BiometricErrorJSON>();
    expectTypeOf<BiometricError["toString"]>().returns.toEqualTypeOf<string>();
  });

  it("details keeps the documented optional facts", () => {
    expectTypeOf<BiometricErrorDetails>().toEqualTypeOf<{
      platform: string;
      arch: string;
      hresult?: string;
      osCode?: number;
      osDomain?: string;
      osMessage?: string;
      subReason?: SubReason;
      userFallback?: boolean;
      canceledBy?: "user" | "system";
      lockedOut?: boolean;
      loadReason?: LoadReason;
      helperReason?: HelperReason;
      windowProblem?: string;
      pathsTried?: string[];
      durationMs?: number;
      isolation?: Isolation;
      unsupportedOption?: UnsupportedOption;
    }>();
  });

  it("toJSON has exactly the logged fields", () => {
    expectTypeOf<BiometricErrorJSON>().toEqualTypeOf<{
      name: "BiometricError";
      code: ResultCode;
      message: string;
      why: string;
      fix: string;
      docsUrl: string;
      details: BiometricErrorDetails;
    }>();
  });
});

describe("client and options", () => {
  it("BiometricsClient methods", () => {
    expectTypeOf<BiometricsClient["isolation"]>().toEqualTypeOf<Isolation>();
    expectTypeOf<BiometricsClient["options"]>().toEqualTypeOf<ClientOptions>();
    expectTypeOf<BiometricsClient["isAvailable"]>().toEqualTypeOf<
      (options?: AvailabilityOptions) => Promise<Availability>
    >();
    expectTypeOf<BiometricsClient["verify"]>().toEqualTypeOf<
      (options?: VerifyOptions) => Promise<VerifyResult>
    >();
    expectTypeOf<BiometricsClient["shutdown"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<BiometricsClient["reload"]>().toEqualTypeOf<() => Promise<void>>();
  });

  it("VerifyOptions: every option is optional; `reason` may come from the client's defaults", () => {
    expectTypeOf<VerifyOptions["reason"]>().toEqualTypeOf<Reason | undefined>();
    expectTypeOf<VerifyOptions>().toExtend<{
      window?: WindowLike | undefined;
      timeoutMs?: number | undefined;
      signal?: AbortSignal | undefined;
      ifWindowHidden?: IfWindowHidden | undefined;
      allowDevicePassword?: boolean | undefined;
      fallbackTitle?: string | undefined;
      cancelTitle?: string | undefined;
    }>();
    expectTypeOf<{ reason: string }>().toExtend<VerifyOptions>();
    expectTypeOf<{ reason: { default: string; macos: string } }>().toExtend<VerifyOptions>();
    expectTypeOf<{ timeoutMs: number }>().toExtend<VerifyOptions>();
    expectTypeOf<{ reason: string; timeoutMs: string }>().not.toExtend<VerifyOptions>();
    expectTypeOf<{ reason: { macos: string } }>().not.toExtend<VerifyOptions>();
  });

  it("option layers (decision 0022)", () => {
    expectTypeOf<Reason>().toEqualTypeOf<
      string | { default: string; macos?: string; windows?: string }
    >();
    expectTypeOf<LockableOption>().toEqualTypeOf<
      "reason" | "allowDevicePassword" | "timeoutMs" | "ifWindowHidden"
    >();
    expectTypeOf<UnsupportedOptionPolicy>().toEqualTypeOf<"fail" | "warn">();
    expectTypeOf<UnsupportedOption>().toEqualTypeOf<"allowDevicePassword">();
    expectTypeOf<AvailabilityOptions>().toEqualTypeOf<{
      allowDevicePassword?: boolean | undefined;
    }>();
    expectTypeOf<PlatformDefaults>().toEqualTypeOf<{
      win32?: VerifyDefaults | undefined;
      darwin?: VerifyDefaults | undefined;
      linux?: VerifyDefaults | undefined;
    }>();
    expectTypeOf<ClientOptions["reason"]>().toEqualTypeOf<"<set>" | "<missing>">();
    expectTypeOf<ClientOptions["lock"]>().toEqualTypeOf<readonly LockableOption[]>();
    expectTypeOf<ClientOptions["unsupported"]>().toEqualTypeOf<readonly UnsupportedOption[]>();
  });

  it("WindowLike accepts a BrowserWindow-like object, a handle Buffer or an HWND bigint", () => {
    expectTypeOf<bigint>().toExtend<WindowLike>();
    expectTypeOf<Buffer>().toExtend<WindowLike>();
    expectTypeOf<{ getNativeWindowHandle(): Buffer }>().toExtend<WindowLike>();
    expectTypeOf<string>().not.toExtend<WindowLike>();
    expectTypeOf<number>().not.toExtend<WindowLike>();
  });

  it("config and logger", () => {
    expectTypeOf<BiometricsConfig>().toEqualTypeOf<{
      isolation?: Isolation | undefined;
      logger?: BiometricsLogger | undefined;
      helperStartupTimeoutMs?: number | undefined;
      defaults?: VerifyDefaults | undefined;
      platforms?: PlatformDefaults | undefined;
      lock?: readonly LockableOption[] | undefined;
      onUnsupportedOption?: UnsupportedOptionPolicy | undefined;
    }>();
    expectTypeOf<BiometricsLogger["warn"]>().toEqualTypeOf<(event: BiometricsLogEvent) => void>();
    expectTypeOf<BiometricsLogEvent["event"]>().toEqualTypeOf<string>();
  });

  it("factory and default client", () => {
    expectTypeOf(createBiometrics).toEqualTypeOf<(config?: BiometricsConfig) => BiometricsClient>();
    expectTypeOf(biometrics).toEqualTypeOf<BiometricsClient>();
    expectTypeOf(BiometricError).toBeConstructibleWith({
      code: "unknown",
      message: "m",
      why: "w",
      fix: "f",
      details: { platform: "win32", arch: "x64" },
    });
  });

  it("selfCheck returns the report", () => {
    expectTypeOf(selfCheck).returns.resolves.toEqualTypeOf<SelfCheckReport>();
    expectTypeOf<SelfCheckReport["isolation"]>().toEqualTypeOf<Isolation>();
    expectTypeOf<SelfCheckReport["options"]>().toEqualTypeOf<ClientOptions>();
  });
});

describe("electron entry points", () => {
  it("renderer results never carry the full error", () => {
    expectTypeOf<RendererVerifyResult>().toEqualTypeOf<
      { ok: true } | { ok: false; code: Exclude<ResultCode, "verified">; message: string }
    >();
    expectTypeOf<RendererAvailability>().toEqualTypeOf<
      | { available: true; biometryType?: BiometryType }
      | { available: false; reason: UnavailableReason; message: string }
    >();
  });

  it("the preload bridge cannot take a window handle", () => {
    expectTypeOf<BiometricsBridge["verify"]>()
      .parameter(0)
      .toEqualTypeOf<{ reason?: string; timeoutMs?: number } | undefined>();
    expectTypeOf<BiometricsBridge["cancel"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf(exposeBiometrics).returns.toEqualTypeOf<BiometricsBridge>();
    expectTypeOf<ExposeBiometricsOptions["key"]>().toEqualTypeOf<string | undefined>();
  });

  it("registerBiometricsIpc needs a client and a sender check, and returns an unregister function", () => {
    expectTypeOf<RegisterBiometricsIpcOptions["client"]>().toEqualTypeOf<BiometricsClient>();
    expectTypeOf<RegisterBiometricsIpcOptions["isTrustedSender"]>().toBeFunction();
    expectTypeOf<RegisterBiometricsIpcOptions["rendererOptions"]>().toEqualTypeOf<
      readonly ("reason" | "timeoutMs")[] | undefined
    >();
    expectTypeOf<
      NonNullable<RegisterBiometricsIpcOptions["resolveOptions"]>
    >().returns.toEqualTypeOf<Omit<VerifyOptions, "window" | "signal"> | undefined>();
    expectTypeOf(registerBiometricsIpc).returns.toEqualTypeOf<() => void>();
  });
});

describe("testing entry point", () => {
  it("the mock is a BiometricsClient", () => {
    expectTypeOf<MockBiometricsClient>().toExtend<BiometricsClient>();
    expectTypeOf(createMockBiometrics).toEqualTypeOf<
      (options?: MockOptions) => MockBiometricsClient
    >();
    expectTypeOf<Exclude<MockOutcome, MacMockName>>().toExtend<ResultCode>();
    expectTypeOf<MacMockName>().toEqualTypeOf<
      | "user_fallback"
      | "system_cancel"
      | "lockout"
      | "no_fingerprints"
      | "no_password"
      | "keyboard_not_paired"
      | "not_interactive"
    >();
    expectTypeOf<"timeout">().not.toExtend<MockOutcome>();
  });
});
