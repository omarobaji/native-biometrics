// Classifies a failed load: OS loader messages and paths inside app.asar.
import { sep } from "node:path";
import type { LoadReason } from "../codes.js";

export function isInsideAsar(path: string): boolean {
  return path.includes(`app.asar${sep}`) || path.includes("app.asar/")
    ? !path.includes("app.asar.unpacked")
    : false;
}

/** Maps an OS loader message to a reason. Unknown messages keep `other` + the raw text. */
export function classifyLoadError(message: string): LoadReason {
  // macOS library validation (hardened runtime), e.g. "code signature in <path>
  // not valid for use in process: mapping process and mapped file (non-platform)
  // have different Team IDs". Checked first: it also says "not permitted".
  if (/different Team IDs|code signature|not valid for use in process/i.test(message)) {
    return "signature_rejected";
  }
  if (
    /not a valid Win32 application|%1 is not a valid|wrong ELF class|incompatible architecture|mach-o file, but is an incompatible architecture|ERROR_BAD_EXE_FORMAT/i.test(
      message,
    )
  ) {
    return "wrong_arch";
  }
  if (/access is denied|EACCES|EPERM|operation not permitted|blocked by|virus/i.test(message)) {
    return "load_blocked";
  }
  return "other";
}
