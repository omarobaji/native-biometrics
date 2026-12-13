import { AutoUnpackNativesPlugin } from "@electron-forge/plugin-auto-unpack-natives";
import { VitePlugin } from "@electron-forge/plugin-vite";

// The Vite plugin packs only .vite/, but native-biometrics is not bundled (see
// vite.main.config.mjs): it has to be on disk next to the app. Keep these folders of node_modules.
const KEEP_MODULES = ["/node_modules/native-biometrics", "/node_modules/@native-biometrics"];

export default {
  packagerConfig: {
    // Native files cannot load from inside app.asar. Together with the plugin below this keeps
    // native-biometrics' .node file in app.asar.unpacked.
    asar: true,
    // Same rule as the Vite plugin's own default (keep only /.vite and package.json), plus the
    // folders above. `file` always starts with "/".
    ignore: (file) => {
      if (!file || file === "/package.json" || file.startsWith("/.vite")) return false;
      if (file === "/node_modules" || file === "/node_modules/@native-biometrics") return false;
      return !KEEP_MODULES.some((keep) => file === keep || file.startsWith(`${keep}/`));
    },
  },
  plugins: [
    // Moves every .node file out of the ASAR when the app is packaged.
    new AutoUnpackNativesPlugin({}),
    new VitePlugin({
      build: [
        { entry: "src/main.js", config: "vite.main.config.mjs", target: "main" },
        { entry: "src/preload.js", config: "vite.preload.config.mjs", target: "preload" },
      ],
      renderer: [{ name: "main_window", config: "vite.renderer.config.mjs" }],
    }),
  ],
};
