// A small secret store: Electron `safeStorage` holds the secret on disk, and
// `reveal()` returns it only after `verify()` succeeds.
//
// This is a UI gate around `safeStorage`, NOT a key tied to the biometric. See the README.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { VerifyOptions, VerifyResult } from "native-biometrics";

/** The part of Electron's `safeStorage` this module uses. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export type RevealResult =
  | { ok: true; secret: string }
  | { ok: false; reason: "no_secret" | "encryption_unavailable" }
  // The biometric result is passed through untouched, so the caller can show
  // the right message for `canceled`, `not_configured`, `timeout`, and so on.
  | { ok: false; reason: "not_verified"; result: Extract<VerifyResult, { ok: false }> };

export interface VaultOptions {
  safeStorage: SafeStorageLike;
  /** Verifies the user. Pass `(options) => biometrics.verify(options)`. */
  verify: (options: VerifyOptions) => Promise<VerifyResult>;
  /** Where the encrypted secret is written, for example `path.join(app.getPath("userData"), "secret.bin")`. */
  file: string;
}

export function createVault({ safeStorage, verify, file }: VaultOptions) {
  return {
    /** Stores a secret. No prompt: the app itself decides what to keep. */
    async store(
      secret: string,
    ): Promise<{ ok: true } | { ok: false; reason: "encryption_unavailable" }> {
      if (!safeStorage.isEncryptionAvailable())
        return { ok: false, reason: "encryption_unavailable" };
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, safeStorage.encryptString(secret));
      return { ok: true };
    },

    /** Returns the secret only after the user has been verified. */
    async reveal(options: VerifyOptions): Promise<RevealResult> {
      // Verify first: a refused or canceled prompt never touches the file.
      const result = await verify(options);
      if (!result.ok) return { ok: false, reason: "not_verified", result };
      if (!safeStorage.isEncryptionAvailable())
        return { ok: false, reason: "encryption_unavailable" };
      let encrypted: Buffer;
      try {
        encrypted = await readFile(file);
      } catch {
        return { ok: false, reason: "no_secret" };
      }
      return { ok: true, secret: safeStorage.decryptString(encrypted) };
    },
  };
}
