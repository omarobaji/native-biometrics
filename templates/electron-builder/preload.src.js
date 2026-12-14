// Preload source. `npm run build` bundles it to dist/preload.js, because a sandboxed preload
// cannot require packages from node_modules.
const { exposeBiometrics } = require("native-biometrics/electron/preload");

// window.biometrics: isAvailable(), verify({ timeoutMs? }), cancel().
exposeBiometrics({ key: "biometrics" });
