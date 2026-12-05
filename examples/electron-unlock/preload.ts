// Preload: exposes a minimal, typed bridge as window.biometrics.
// The renderer can ask for availability and request verification;
// it cannot pass a window handle or reach the native module directly.
import { exposeBiometrics } from "native-biometrics/electron/preload";

exposeBiometrics({ key: "biometrics" });

// window.biometrics now has:
//   isAvailable(): Promise<Availability>
//   verify({ reason, timeoutMs? }): Promise<VerifyResult>
//   cancel(): Promise<void>   // stops waiting, resolves "aborted" (the Windows dialog may stay)
