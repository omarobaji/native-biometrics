// Confirms the operator with Windows Hello / Touch ID before deploying to production.
import { biometrics } from "native-biometrics";

const target = process.argv[2] ?? "staging";

async function main(): Promise<number> {
  if (target !== "production") return 0; // only production needs confirmation

  const availability = await biometrics.isAvailable();
  if (!availability.available) {
    console.error(availability.error.toString()); // what, why, fix, docs link
    console.error("\nCannot confirm the operator, so the production deploy is blocked.");
    return 2;
  }

  const result = await biometrics.verify({
    reason: "Confirm deploy to PRODUCTION",
    timeoutMs: 30_000,
  });

  if (result.ok) {
    console.log("Operator confirmed. Deploying to production…");
    return 0;
  }

  switch (result.code) {
    case "canceled":
    case "timeout":
    case "retries_exhausted":
      console.error(`Deploy not confirmed (${result.code}).`);
      return 1;
    default:
      console.error(result.error.toString());
      return 2;
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    // A bug in this script, not a refusal: never let it look like a confirmed deploy.
    console.error(error);
    process.exit(2);
  },
);
