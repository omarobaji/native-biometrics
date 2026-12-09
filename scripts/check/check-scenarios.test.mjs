import assert from "node:assert/strict";
import { test } from "node:test";
import { checkScenarios, planIds, referencedIds, scenarioIds } from "./check-scenarios.mjs";

const scenarios =
  "| ID | Scenario | Owner |\n|---|---|---|\n| L1 | a | Package |\n| L2 | b | OS |\n| C1 | c | Package |\n| C2 | d | OS |\n| Q9 | e | App |\n";
const plan = [
  "## 21. Scenario traceability",
  "",
  "| Scenario IDs (design/SCENARIOS.md) | Delivered in |",
  "|---|---|",
  "| L1 Prebuilt | Phase 7 |",
  "| L2 No DLLs | Phase 0 |",
  "| C1–C2 Availability | Phase 2 |",
  "| Q9 Other | Phase 5 |",
  "",
  "## 22. Risk register",
  "| R-1 | not a scenario |",
].join("\n");

test("reads scenario IDs from the first table column", () => {
  assert.deepEqual(scenarioIds(scenarios), ["L1", "L2", "C1", "C2", "Q9"]);
});

test("expands ranges and lists in PLAN §21 and stops at the next section", () => {
  assert.deepEqual([...planIds(plan)].sort(), ["C1", "C2", "L1", "L2", "Q9"]);
  assert.deepEqual([...planIds("## 21. Scenario traceability\n| C1–C3, C6 x | y |\n")].sort(), [
    "C1",
    "C2",
    "C3",
    "C6",
  ]);
});

test("finds whole-word IDs only", () => {
  assert.deepEqual([...referencedIds("// L1 and C2; FOOL1 FOOC2 L10")].sort(), ["C2", "L1", "L10"]);
});

const base = () => ({
  ids: scenarioIds(scenarios),
  plan: planIds(plan),
  referenced: new Set(["L1", "L2", "C1", "C2", "Q9"]),
  status: {},
});

test("a fully traced set passes", () => {
  assert.deepEqual(checkScenarios(base()).problems, []);
});

test("an ID missing from PLAN §21 fails", () => {
  const i = base();
  i.plan.delete("L2");
  assert.match(checkScenarios(i).problems.join("\n"), /L2 .*not in PLAN\.md §21/);
});

test("an ID with no test reference and no status fails; with a status it is a listed gap", () => {
  const i = base();
  i.referenced.delete("C1");
  assert.match(checkScenarios(i).problems.join("\n"), /C1 has no test reference/);
  i.status = { C1: "manual" };
  const r = checkScenarios(i);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.gaps, ["C1 (manual)"]);
});

test("a stale or invalid status entry fails", () => {
  const i = base();
  i.status = { L1: "future", ZZ1: "manual", C1: "maybe" };
  const p = checkScenarios(i).problems.join("\n");
  assert.match(p, /L1 has a test reference/);
  assert.match(p, /unknown scenario ZZ1/);
  assert.match(p, /C1: status must be/);
});

test("a PLAN ID that SCENARIOS does not have fails", () => {
  const i = base();
  i.plan.add("L9");
  assert.match(checkScenarios(i).problems.join("\n"), /L9, which is not in design\/SCENARIOS\.md/);
});
