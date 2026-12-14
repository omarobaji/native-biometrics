// Vite bundles this file, so the sandboxed preload can use native-biometrics' bridge.
import { exposeBiometrics } from "native-biometrics/electron/preload";

// window.biometrics: isAvailable(), verify({ timeoutMs? }), cancel().
exposeBiometrics({ key: "biometrics" });
