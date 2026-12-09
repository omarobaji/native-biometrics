// The "Report a device test" issue form: structural checks against GitHub's
// issue-form schema (top-level keys, body item types, unique ids, required
// labels), plus the README "Tested on" table that the form feeds.
// Line-based on purpose: this repo has no YAML dependency to add for one file.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../../..");
const form = readFileSync(resolve(root, ".github/ISSUE_TEMPLATE/device-report.yml"), "utf8");
const readme = readFileSync(resolve(root, "README.md"), "utf8");

// Body items start at "  - type: <kind>" (two-space indent under `body:`).
const items = [...form.matchAll(/^ {2}- type: (\w+)$/gm)].map((m) => m[1]);
const ids = [...form.matchAll(/^ {4}id: (\S+)$/gm)].map((m) => m[1]);

describe("device-report issue form", () => {
  it("has the top-level keys GitHub requires", () => {
    expect(form).toMatch(/^name: \S/m);
    expect(form).toMatch(/^description: \S/m);
    expect(form).toMatch(/^body:$/m);
    expect(form).not.toContain("\t");
  });

  it("only uses body types GitHub supports", () => {
    expect(items.length).toBeGreaterThan(0);
    for (const t of items) {
      expect(["markdown", "textarea", "input", "dropdown", "checkboxes"]).toContain(t);
    }
  });

  it("gives every non-markdown item a unique id, a label and options where needed", () => {
    const fields = items.filter((t) => t !== "markdown");
    expect(ids).toHaveLength(fields.length);
    expect(new Set(ids).size).toBe(ids.length);
    expect(form.match(/^ {6}label: \S/gm)?.length).toBe(fields.length);
    expect(form.match(/^ {6}options:$/gm)?.length).toBe(
      items.filter((t) => t === "dropdown").length,
    );
  });

  it("asks for the fields the backlog task names", () => {
    for (const id of [
      "device",
      "windows",
      "authenticator",
      "cpu",
      "runtime",
      "self-check",
      "verify",
      "verify-electron",
      "odd",
    ]) {
      expect(ids).toContain(id);
    }
    expect(form).toContain("npx native-biometrics self-check");
    expect(form).toContain("npx native-biometrics verify --electron");
  });
});

describe("README device table", () => {
  it("has a Tested on section with a Windows 11 x64 PIN row", () => {
    expect(readme).toMatch(/^#{2,3} Tested on$/m);
    expect(readme).toMatch(/\| Windows 11[^|]*\| x64 \| PIN \|/);
  });

  it("links the report form and the device testing page", () => {
    expect(readme).toContain("issues/new?template=device-report.yml");
    expect(readme).toContain("docs/device-testing/windows.md");
  });
});

describe("bug report form and PR template", () => {
  const bug = readFileSync(resolve(root, ".github/ISSUE_TEMPLATE/bug_report.yml"), "utf8");
  const pr = readFileSync(resolve(root, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8");

  it("requires the self-check output in a bug report", () => {
    const block = bug.slice(bug.indexOf("id: self-check"));
    const field = block.slice(0, block.indexOf("\n  - type:"));
    expect(field).toContain("native-biometrics self-check");
    expect(field).toMatch(/required: true/);
  });

  it("has a PR template that points at the CONTRIBUTING checklist", () => {
    expect(pr).toContain("CONTRIBUTING.md#pull-request-checklist");
    expect(pr).toContain("npm run check");
    expect(pr).toContain("changeset");
  });
});
