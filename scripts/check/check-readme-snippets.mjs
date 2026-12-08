#!/usr/bin/env node
// Extracts the ```ts / ```typescript blocks from README.md and typechecks them against the
// BUILT package (backlog DOC2). Run `npm run build:ts` first.
//
// Imports of "native-biometrics" resolve through the workspace link to the package's `exports`
// (the built .d.mts files), exactly as a user's project would. `electron` is not a dependency of
// this repo, so a minimal ambient stub stands in for the few Electron members the README uses; it
// checks our side of the snippet (the `window` option accepts what `BrowserWindow` provides), not
// Electron's API. `vault` is the app's own code and is declared as a stub too.
//
// A block is skipped only when the line before its fence is `<!-- snippet: skip -->`.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

export const AMBIENT_STUBS = `declare module "electron" {
  export interface WebContents {
    send(channel: string, ...args: unknown[]): void;
  }
  export class BrowserWindow {
    static fromWebContents(webContents: WebContents): BrowserWindow | null;
    getNativeWindowHandle(): Buffer;
    isDestroyed(): boolean;
  }
  export const app: { whenReady(): Promise<void>; quit(): void };
  export const ipcMain: {
    handle(
      channel: string,
      listener: (event: { sender: WebContents }, ...args: unknown[]) => unknown,
    ): void;
  };
}
declare const vault: { unlockWithDeviceKey(): Promise<unknown> };
`;

/**
 * @param {string} markdown
 * @returns {{ line: number, code: string }[]} typescript blocks, with the 1-based line of the
 *   first code line
 */
export function extractTsBlocks(markdown) {
  const lines = markdown.split("\n");
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^```(ts|typescript)\s*$/.exec(lines[i] ?? "");
    if (!open) continue;
    const skip = (lines[i - 1] ?? "").trim() === "<!-- snippet: skip -->";
    const body = [];
    let j = i + 1;
    while (j < lines.length && !/^```\s*$/.test(lines[j] ?? "")) {
      body.push(lines[j]);
      j++;
    }
    if (j >= lines.length) throw new Error(`Unclosed code fence opened at line ${i + 1}.`);
    if (!skip) blocks.push({ line: i + 2, code: body.join("\n") });
    i = j;
  }
  return blocks;
}

/**
 * Writes one module per block plus a tsconfig into `dir`.
 * @returns {string[]} file names written
 */
export function writeProject(dir, blocks) {
  mkdirSync(dir, { recursive: true });
  const files = blocks.map((b, n) => {
    const name = `snippet-${n + 1}-line-${b.line}.ts`;
    // `export {}` keeps every snippet its own module even if it has no imports.
    writeFileSync(join(dir, name), `${b.code}\nexport {};\n`);
    return name;
  });
  writeFileSync(join(dir, "stubs.d.ts"), AMBIENT_STUBS);
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify(
      {
        extends: join(root, "tsconfig.base.json"),
        compilerOptions: {
          noEmit: true,
          // README snippets are fragments; they are not held to the library's declaration rules.
          isolatedDeclarations: false,
          declaration: false,
        },
        include: ["*.ts"],
      },
      null,
      2,
    ),
  );
  return files;
}

/**
 * @param {string} markdown
 * @returns {{ ok: boolean, count: number, output: string }}
 */
export function checkMarkdown(markdown) {
  const blocks = extractTsBlocks(markdown);
  if (blocks.length === 0) {
    return { ok: false, count: 0, output: "no ts blocks found (expected at least one)." };
  }
  // Inside the repo so "native-biometrics" resolves through root node_modules (workspace link).
  const base = join(root, "node_modules", ".cache");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "readme-snippets-"));
  try {
    writeProject(dir, blocks);
    const tsc = join(root, "node_modules/typescript/bin/tsc");
    const run = spawnSync(process.execPath, [tsc, "-p", join(dir, "tsconfig.json")], {
      encoding: "utf8",
    });
    return {
      ok: run.status === 0,
      count: blocks.length,
      output: `${run.stdout}${run.stderr}`.trim(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const builtTypes = join(root, "packages/native-biometrics/dist/index.d.mts");
  if (!existsSync(builtTypes)) {
    console.error(
      `check-readme-snippets: ${builtTypes} is missing. Run \`npm run build:ts\` first.`,
    );
    return 1;
  }
  const result = checkMarkdown(readFileSync(join(root, "README.md"), "utf8"));
  if (!result.ok) {
    console.error(`check-readme-snippets: README.md snippets do not typecheck.\n${result.output}`);
    console.error(
      "File names are snippet-<n>-line-<L>.ts, where L is the README line of the first code line.",
    );
    return 1;
  }
  console.log(`check-readme-snippets: ${result.count} README snippet(s) typecheck.`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
