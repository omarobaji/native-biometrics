// Which binary package serves which platform and CPU (napi-rs naming, decision 0013).
// The only place in the loader that lists platforms (decision 0023).

/** Folder / package suffix per supported `platform-arch` (napi-rs naming, decision 0013). */
export const SUPPORTED_TARGETS: Readonly<Record<string, string>> = {
  "win32-x64": "win32-x64-msvc",
  "win32-arm64": "win32-arm64-msvc",
  // 32-bit Node/Electron, including 32-bit apps on 64-bit Windows (decision 0017).
  "win32-ia32": "win32-ia32-msvc",
  // One universal binary for both Mac CPUs, so an Intel machine packaging an
  // Apple silicon app needs no --cpu flag (decision 0022, D-M3).
  "darwin-x64": "darwin-universal",
  "darwin-arm64": "darwin-universal",
};

export function platformPackageName(folder: string): string {
  return `@native-biometrics/binding-${folder}`;
}

export function binaryFileName(folder: string): string {
  return `native-biometrics.${folder}.node`;
}
