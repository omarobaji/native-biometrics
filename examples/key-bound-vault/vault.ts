// A vault that Windows Hello OR the master password can open (envelope encryption).
//
// One random data key encrypts the data. It is stored twice, wrapped once by each
// way in, so losing the Windows Hello key never loses the data.
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  type ScryptOptions,
  scrypt,
} from "node:crypto";
import { createProtectedKeys, type KeyFailureCode } from "native-biometrics/experimental";

const keys = createProtectedKeys({ namespace: "com.example.key-bound-vault" });
/** One key per vault. An app with several vaults gives each its own id. */
const KEY_ID = "vault";

/** What the app writes to disk. Nothing in it opens the vault by itself. */
export interface VaultFile {
  salt: string;
  wrappedByPassword: string;
  wrappedByHello?: string;
  data: string;
}

/** AES-256-GCM: 12-byte nonce, 16-byte tag, ciphertext. `label` stops one blob being swapped for another. */
function seal(key: Uint8Array, plain: Uint8Array, label: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(Buffer.from(label));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
}

/** Throws if the key is wrong or the blob was changed. */
function unseal(key: Uint8Array, sealed: string, label: string): Buffer {
  const bytes = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from(label)).setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

const SCRYPT: ScryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

function passwordKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), Buffer.from(salt, "base64"), 32, SCRYPT, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function createVault(password: string, secret: string): Promise<VaultFile> {
  const salt = randomBytes(16).toString("base64");
  const dataKey = randomBytes(32);
  const wrapper = await passwordKey(password, salt);
  const file: VaultFile = {
    salt,
    wrappedByPassword: seal(wrapper, dataKey, "password"),
    data: seal(dataKey, Buffer.from(secret), "data"),
  };
  wrapper.fill(0);
  dataKey.fill(0);
  return file;
}

async function dataKeyFromPassword(file: VaultFile, password: string): Promise<Buffer> {
  const wrapper = await passwordKey(password, file.salt);
  try {
    return unseal(wrapper, file.wrappedByPassword, "password");
  } finally {
    wrapper.fill(0);
  }
}

function readData(file: VaultFile, dataKey: Buffer): string {
  try {
    return unseal(dataKey, file.data, "data").toString();
  } finally {
    dataKey.fill(0);
  }
}

/** The way in that always works. Throws on a wrong password. */
export async function openWithPassword(file: VaultFile, password: string): Promise<string> {
  return readData(file, await dataKeyFromPassword(file, password));
}

/**
 * "Unlock with Windows Hello" switched on in settings. Needs the password, to get
 * at the data key. Prompts twice: once to create the key, once to use it.
 *
 * Always a new key: a key left from before (an interrupted setup, a delete that
 * failed) may have been read by someone, and nothing else depends on it, since
 * the vault opens with the password while Hello is off.
 */
export async function enableHello(
  file: VaultFile,
  password: string,
): Promise<VaultFile | KeyFailureCode> {
  const reason = "Turn on Windows Hello for your vault";
  const dataKey = await dataKeyFromPassword(file, password);
  try {
    const deleted = await keys.delete(KEY_ID);
    if (!deleted.ok) return deleted.code;
    const created = await keys.create(KEY_ID, { reason });
    if (!created.ok) return created.code;
    const unlocked = await keys.unlock(KEY_ID, { reason });
    if (!unlocked.ok) return unlocked.code;
    try {
      return { ...file, wrappedByHello: seal(unlocked.key, dataKey, "hello") };
    } finally {
      unlocked.key.fill(0);
    }
  } finally {
    dataKey.fill(0);
  }
}

/** Opens with Windows Hello. Any `false` means: show the password field. */
export async function openWithHello(
  file: VaultFile,
): Promise<{ ok: true; secret: string } | { ok: false; code: KeyFailureCode | "key_changed" }> {
  if (file.wrappedByHello === undefined) return { ok: false, code: "key_not_found" };
  const unlocked = await keys.unlock(KEY_ID, { reason: "Unlock your vault" });
  if (!unlocked.ok) return { ok: false, code: unlocked.code };
  let dataKey: Buffer;
  try {
    dataKey = unseal(unlocked.key, file.wrappedByHello, "hello");
  } catch {
    // Another key with the same id (Windows Hello was reset and set up again).
    return { ok: false, code: "key_changed" };
  } finally {
    unlocked.key.fill(0);
  }
  // Outside the catch: a damaged data blob is a real error, not a changed key.
  return { ok: true, secret: readData(file, dataKey) };
}

/**
 * "Unlock with Windows Hello" switched off. The password still opens the vault.
 * Dropping the Hello copy is what turns it off; if the delete fails, the key
 * left behind opens nothing, and `enableHello` replaces it.
 */
export async function disableHello(file: VaultFile): Promise<VaultFile> {
  await keys.delete(KEY_ID);
  const { wrappedByHello: _, ...rest } = file;
  return rest;
}

/**
 * After a suspected compromise (malware on the PC, a Windows Hello prompt the
 * user approved by mistake): a new data key, the data encrypted again, and the
 * Hello copy dropped. Replacing only the Hello key would not help: whoever read
 * it, or the app's memory after an unlock, may also have the data key. Call
 * `enableHello` afterwards to turn Hello back on with a new key.
 */
export async function rotateKeys(file: VaultFile, password: string): Promise<VaultFile> {
  const secret = await openWithPassword(file, password);
  await keys.delete(KEY_ID);
  return createVault(password, secret);
}
