// Decides whether a packaged fixture behaved as expected (backlog EL1). Pure, so it is unit-tested
// on every OS; scripts/fixtures/run-fixtures.mjs feeds it the real self-check report.
//
// Two expectations:
//   "loads"       the binary was unpacked: the self-check loaded it from app.asar.unpacked
//   "binary_in_asar"  the binary stayed inside app.asar: the loader refused it with
//                 code native_load_failed and details.loadReason binary_in_asar (docs/ERRORS.md)
//
// A negative fixture passes ONLY when the expected error appears. A crash, a missing report or a
// different error code is a failure, so it cannot go green for the wrong reason.

/**
 * @param {"loads" | "binary_in_asar"} expectation
 * @param {unknown} report the parsed JSON written by the packaged app, or undefined if none
 * @returns {string[]} problems, empty when the fixture behaved as expected
 */
export function checkReport(expectation, report) {
  if (report === undefined || report === null || typeof report !== "object") {
    return ["The packaged app wrote no self-check report."];
  }
  const r = /** @type {Record<string, any>} */ (report);
  if (typeof r.crash === "string") return [`The packaged app crashed: ${r.crash}`];
  const binary = r.binary;
  if (binary === undefined || typeof binary !== "object" || binary === null) {
    return ["The report has no `binary` section."];
  }
  if (expectation === "loads") {
    const problems = [];
    if (binary.loaded !== true) {
      problems.push(
        `Expected the binary to load, but it did not (error code: ${binary.error?.code ?? "none"}).`,
      );
    }
    const path = typeof binary.path === "string" ? binary.path : "";
    if (!path.includes("app.asar.unpacked")) {
      problems.push(`Expected the binary path to contain app.asar.unpacked, got "${path}".`);
    }
    return problems;
  }
  if (expectation === "binary_in_asar") {
    const problems = [];
    if (binary.loaded === true) {
      problems.push("Expected the load to fail with binary_in_asar, but the binary loaded.");
    }
    const code = binary.error?.code;
    const reason = binary.error?.details?.loadReason;
    if (code !== "native_load_failed" || reason !== "binary_in_asar") {
      problems.push(
        `Expected error native_load_failed with loadReason binary_in_asar, got ${code ?? "none"} / ${reason ?? "none"}.`,
      );
    }
    return problems;
  }
  return [`Unknown expectation "${expectation}".`];
}
