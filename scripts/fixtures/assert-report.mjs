// Decides whether a packaged fixture behaved as expected (backlog EL1). Pure, so it is unit-tested
// on every OS; scripts/fixtures/run-fixtures.mjs feeds it the real self-check report.
//
// Three expectations:
//   "loads"       the binary was unpacked: the self-check loaded it from app.asar.unpacked, in the
//                 main process and in the helpers of isolation "process" and "worker", and a
//                 prompt through each helper was answered
//   "binary_in_asar"  the binary stayed inside app.asar: the loader refused it with
//                 code native_load_failed and details.loadReason binary_in_asar (docs/ERRORS.md)
//   "signature_rejected"  macOS library validation refused the binary: code native_load_failed and
//                 details.loadReason signature_rejected
//
// A negative fixture passes ONLY when the expected error appears. A crash, a missing report or a
// different error code is a failure, so it cannot go green for the wrong reason.

/**
 * @param {"loads" | "binary_in_asar" | "signature_rejected"} expectation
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
    const problems = loadProblems("none", binary);
    for (const isolation of ["process", "worker"]) {
      const answer = r.isolations?.[isolation];
      if (typeof answer !== "object" || answer === null) {
        problems.push(`The report says nothing about isolation "${isolation}".`);
        continue;
      }
      problems.push(...loadProblems(isolation, answer.binary ?? {}));
      if (answer.verify !== "verified") {
        problems.push(
          `Isolation "${isolation}": expected the mock prompt to verify, got ${answer.verify ?? "none"}.`,
        );
      }
    }
    return problems;
  }
  if (expectation === "binary_in_asar" || expectation === "signature_rejected") {
    const problems = [];
    if (binary.loaded === true) {
      problems.push(`Expected the load to fail with ${expectation}, but the binary loaded.`);
    }
    const code = binary.error?.code;
    const reason = binary.error?.details?.loadReason;
    if (code !== "native_load_failed" || reason !== expectation) {
      problems.push(
        `Expected error native_load_failed with loadReason ${expectation}, got ${code ?? "none"} / ${reason ?? "none"}.`,
      );
    }
    return problems;
  }
  return [`Unknown expectation "${expectation}".`];
}

/** Problems with one isolation mode's `binary` section. */
function loadProblems(isolation, binary) {
  const problems = [];
  if (binary.loaded !== true) {
    problems.push(
      `Isolation "${isolation}": expected the binary to load, but it did not (error code: ${binary.error?.code ?? "none"}).`,
    );
  }
  const path = typeof binary.path === "string" ? binary.path : "";
  if (!path.includes("app.asar.unpacked")) {
    problems.push(
      `Isolation "${isolation}": expected the binary path to contain app.asar.unpacked, got "${path}".`,
    );
  }
  return problems;
}
