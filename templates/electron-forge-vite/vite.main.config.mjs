import { defineConfig } from "vite";

// native-biometrics loads a native binary from node_modules at run time: Vite must leave it as a
// plain require() instead of bundling it.
export default defineConfig({
  build: {
    rollupOptions: {
      external: ["native-biometrics", /^native-biometrics\//, /^@native-biometrics\//],
    },
  },
});
