import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ReviewabilityResultParser } from "../../src/steps/reviewability-result.ts";

function jsonBlock(value: unknown): string {
  return ["```json", JSON.stringify(value), "```"].join("\n");
}

function parsedReport(output: string, succeeded = true): string {
  const result = ReviewabilityResultParser.parse({ succeeded, output });
  assert.equal(result.verdict, "fail");
  return result.report;
}

describe("ReviewabilityResultParser.parse", () => {
  it("parses a pass verdict", () => {
    assert.deepEqual(ReviewabilityResultParser.parse({ succeeded: true, output: `Reviewed.\n\n${jsonBlock({ verdict: "pass" })}\n` }), { verdict: "pass" });
  });

  it("parses a fail verdict with its report", () => {
    const failResult = { verdict: "fail", report: "The PR description has no before and after." };

    assert.deepEqual(ReviewabilityResultParser.parse({ succeeded: true, output: jsonBlock(failResult) }), failResult);
  });

  it("parses the last json block when there are several", () => {
    const output = [jsonBlock({ verdict: "fail", report: "Draft." }), jsonBlock({ verdict: "pass" })].join("\n");

    assert.deepEqual(ReviewabilityResultParser.parse({ succeeded: true, output }), { verdict: "pass" });
  });

  it("fails with the Harness output when the Harness did not succeed", () => {
    assert.match(parsedReport(`crashed\n${jsonBlock({ verdict: "pass" })}`, false), /did not succeed[\s\S]*crashed/);
  });

  it("fails naming the problem for output without a json block, with invalid JSON or off the schema", () => {
    assert.match(parsedReport("Looks reviewable."), /no json block/);
    assert.match(parsedReport("```json\n{ verdict: pass }\n```"), /not valid JSON/);
    assert.match(parsedReport(jsonBlock({ verdict: "maybe" })), /does not match the schema/);
    assert.match(parsedReport(jsonBlock({ verdict: "fail", report: "" })), /does not match the schema/);
  });
});
