// The approval gate, kept free of any MCP code so it can be tested with the mock client.
import type { VerifyResult } from "native-biometrics";

/** The part of the client this gate uses. `biometrics` and the mock client both fit. */
export interface Verifier {
  verify(options: { reason: string; timeoutMs?: number }): Promise<VerifyResult>;
}

export type Approval = { approved: true } | { approved: false; message: string };

/**
 * Asks the person at the keyboard before a sensitive tool runs.
 * Anything other than `ok` is a refusal; the message is written for the agent, so it
 * can tell the user what happened instead of retrying blindly.
 */
export async function approve(verifier: Verifier, reason: string): Promise<Approval> {
  const result = await verifier.verify({ reason, timeoutMs: 30_000 });
  if (result.ok) return { approved: true };
  switch (result.code) {
    case "canceled":
    case "timeout":
    case "retries_exhausted":
      return {
        approved: false,
        message: `Not run: the user did not approve (${result.code}). Ask them before trying again.`,
      };
    case "not_configured":
    case "device_not_present":
      return {
        approved: false,
        message: `Not run: this machine cannot ask for approval (${result.code}). Tell the user to set up Windows Hello or Touch ID.`,
      };
    default:
      return {
        approved: false,
        message: `Not run: approval could not be requested (${result.code}).`,
      };
  }
}
