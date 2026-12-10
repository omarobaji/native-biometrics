// npx native-biometrics <command>
//   self-check                  print the diagnostic report (JSON)
//   verify [--reason <text>] [--timeout <ms>] [--isolation none|process]
//                               show a real, unowned prompt and print the result (device testing)
//   verify --electron [--reason <text>] [--timeout <ms>]
//                               same, but in a small window of the project's own Electron,
//                               with the prompt attached to that window
//   verify-package --platform <p> --arch <a> <dir>
//                               check that a packaged app contains the binary for that platform/CPU
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBiometrics } from "./client.js";
import type { Isolation } from "./codes.js";
import { selfCheck } from "./self-check.js";
import { verifyPackage } from "./verify-package.js";

function arg(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  switch (command) {
    case "self-check": {
      print(JSON.stringify(await selfCheck(), null, 2));
      return 0;
    }
    case "verify": {
      if (args.includes("--electron"))
        return verifyInElectron(args.filter((a) => a !== "--electron"));
      const isolation = (arg(args, "--isolation") ?? "none") as Isolation;
      const client = createBiometrics({
        isolation,
        logger: {
          debug: () => {},
          info: (e) => process.stderr.write(`info  ${JSON.stringify(e)}\n`),
          warn: (e) => process.stderr.write(`warn  ${JSON.stringify(e)}\n`),
          error: (e) => process.stderr.write(`error ${JSON.stringify(e)}\n`),
        },
      });
      const availability = await client.isAvailable();
      if (!availability.available) {
        print(availability.error.toString());
        await client.shutdown();
        return 2;
      }
      const timeout = arg(args, "--timeout");
      const result = await client.verify({
        // macOS shows "<app> is trying to <reason>", so the default reads as an action.
        reason: arg(args, "--reason") ?? "run a native-biometrics device test",
        ...(timeout === undefined ? {} : { timeoutMs: Number(timeout) }),
      });
      print(result.ok ? "verified" : result.error.toString());
      await client.shutdown();
      return result.ok ? 0 : 1;
    }
    case "verify-package": {
      const outcome = verifyPackage(args);
      for (const line of outcome.lines) print(line);
      return outcome.exitCode;
    }
    default:
      print("Usage: native-biometrics <self-check | verify [--electron] | verify-package>");
      return command === undefined || command === "--help" ? 0 : 2;
  }
}

/**
 * Runs bin/electron-demo.cjs with the Electron installed in the current project,
 * so nothing is downloaded. Exit codes match `verify`.
 */
async function verifyInElectron(args: string[]): Promise<number> {
  let electron: unknown;
  try {
    electron = createRequire(join(process.cwd(), "package.json"))("electron");
  } catch {
    electron = undefined;
  }
  if (typeof electron !== "string") {
    print(
      `FAIL: no Electron found from ${process.cwd()}.
` +
        "  Fix: run this inside your Electron project (where `electron` is installed), " +
        "or use `npx native-biometrics verify` for a prompt from the terminal.",
    );
    return 2;
  }
  const script = fileURLToPath(new URL("../bin/electron-demo.cjs", import.meta.url));
  const env = { ...process.env };
  delete env["ELECTRON_RUN_AS_NODE"];
  return await new Promise<number>((resolve) => {
    const child = spawn(electron as string, [script, ...args], { stdio: "inherit", env });
    child.on("error", (error) => {
      print(`FAIL: could not start Electron (${electron as string}): ${error.message}`);
      resolve(2);
    });
    child.on("exit", (code) => resolve(code ?? 2));
  });
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`native-biometrics: unexpected error: ${String(error)}\n`);
    process.exitCode = 2;
  },
);
