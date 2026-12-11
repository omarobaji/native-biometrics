#!/usr/bin/env node
// Backlog PV2 check, Windows only: `binarySignature()` through the real binary.
//
//   node scripts/device/smoke-signature.mjs
//
// 1. The built binary is unsigned: expects `unsigned`.
// 2. A copy signed with a throwaway self-signed code-signing certificate that
//    Windows does not trust: expects `invalid`.
// 3. The same signed copy after the certificate is added to the machine's trusted
//    roots: expects `signed` with the certificate's name as `signer`. Step 3 changes
//    the trusted roots, so it only runs when CI=true (a disposable runner) or
//    with --trust-test-certificate.
//
// Each probe runs in its own Node process so nothing is cached between them.
// Exit codes: 0 ok · 1 setup failed · 2 a status was not the expected one · 3 nothing to check here.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  console.warn("[smoke-signature] Windows only: nothing to check on this host.");
  process.exit(3);
}

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const folder = `win32-${process.arch}-msvc`;
const original = join(repoRoot, "npm", folder, `native-biometrics.${folder}.node`);
if (!existsSync(original)) {
  console.error(
    `[smoke-signature] ${original} is missing.\n  Fix: run \`npm run build:debug\` first.`,
  );
  process.exit(1);
}

const SUBJECT = "native-biometrics CI test certificate";
const work = mkdtempSync(join(tmpdir(), "nb-signature-"));
const signed = join(work, "signed.node");
const cer = join(work, "test.cer");
const trust = process.env["CI"] === "true" || process.argv.includes("--trust-test-certificate");
let failed = false;

function powershell(script) {
  // Windows PowerShell 5.1 fails to autoload its modules when it inherits the
  // PSModulePath of PowerShell 7 (the runner's default shell), so drop it.
  const { PSModulePath: _inherited, ...env } = process.env;
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    env,
  });
}

function probe(file) {
  const code = "console.log(JSON.stringify(require(process.argv[1]).binarySignature()))";
  const out = execFileSync(process.execPath, ["-e", code, file], { encoding: "utf8" });
  return JSON.parse(out.trim());
}

function expect(label, got, status, extra) {
  const ok = got.status === status && (extra === undefined || extra(got));
  console.warn(`[smoke-signature] ${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(got)}`);
  if (!ok) failed = true;
}

try {
  expect("built binary", probe(original), "unsigned", (r) => r.signer === undefined);

  copyFileSync(original, signed);
  powershell(
    [
      `$cert = New-SelfSignedCertificate -Subject 'CN=${SUBJECT}' -Type CodeSigningCert -CertStoreLocation Cert:\\CurrentUser\\My`,
      `Set-AuthenticodeSignature -FilePath '${signed}' -Certificate $cert -HashAlgorithm SHA256 | Out-Null`,
      `Export-Certificate -Cert $cert -FilePath '${cer}' | Out-Null`,
    ].join("; "),
  );
  expect("signed with an untrusted certificate", probe(signed), "invalid", (r) => r.reason);

  if (trust) {
    powershell(
      `Import-Certificate -FilePath '${cer}' -CertStoreLocation Cert:\\LocalMachine\\Root | Out-Null`,
    );
    expect(
      "signed with a trusted certificate",
      probe(signed),
      "signed",
      (r) => r.signer === SUBJECT,
    );
  } else {
    console.warn("[smoke-signature] skipped the trusted-certificate case (not CI).");
  }
} catch (error) {
  console.error(
    `[smoke-signature] setup failed: ${error instanceof Error ? error.message : String(error)}\n` +
      "  Why: PowerShell could not create or apply the test certificate, or the probe crashed.\n" +
      "  Fix: read the message above; the probe itself is crates/core/src/platform/windows/authenticode.rs.",
  );
  process.exit(1);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 2 : 0);
