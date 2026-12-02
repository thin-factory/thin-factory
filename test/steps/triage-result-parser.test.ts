import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TriageResultParser } from "../../src/steps/triage-result.ts";

const PROPOSAL = {
  issueId: "issue-1",
  fieldWrites: { description: "## Acceptance criteria\n\n- A kudos shows on the page.", priority: "high" },
  labels: ["frontend"],
  rank: 1,
  ready: true,
  suggestion: "Split moderation into its own Issue.",
};

class TriageOutputs {
  static jsonBlock(value: unknown): string {
    return ["```json", JSON.stringify(value), "```"].join("\n");
  }

  static failedReport(output: string, succeeded = true): string {
    const result = TriageResultParser.parse({ succeeded, output });
    assert.equal(result.kind, "failed");
    return result.report;
  }
}

describe("TriageResultParser.parse", () => {
  it("parses the proposals in the last json block", () => {
    const output = [TriageOutputs.jsonBlock([]), "Triaged.", TriageOutputs.jsonBlock([PROPOSAL])].join("\n");

    assert.deepEqual(TriageResultParser.parse({ succeeded: true, output }), { kind: "proposals", proposals: [PROPOSAL] });
  });

  it("reads an absent fieldWrites, labels, rank and suggestion as none", () => {
    const output = TriageOutputs.jsonBlock([{ issueId: "issue-2", ready: false }]);

    assert.deepEqual(TriageResultParser.parse({ succeeded: true, output }), {
      kind: "proposals",
      proposals: [{ issueId: "issue-2", fieldWrites: {}, labels: [], ready: false }],
    });
  });

  it("fails when the Harness did not succeed, naming its output", () => {
    assert.match(TriageOutputs.failedReport("Rate limited.", false), /The Harness did not succeed:\n\nRate limited\./);
  });

  it("fails when the output has no json block", () => {
    assert.match(TriageOutputs.failedReport("Triaged."), /The Triage output has no json block\./);
  });

  it("fails when the proposals do not match the schema", () => {
    const invalidOutputs = [
      { proposals: [PROPOSAL] },
      [{ ...PROPOSAL, ready: "yes" }],
      [{ ...PROPOSAL, fieldWrites: { priority: "critical" } }],
      [{ ...PROPOSAL, issueId: "" }],
      [{ ...PROPOSAL, fieldWrites: { title: "" } }],
    ];

    for (const invalidOutput of invalidOutputs) {
      assert.match(TriageOutputs.failedReport(TriageOutputs.jsonBlock(invalidOutput)), /The Triage result does not match the schema/);
    }
  });
});
