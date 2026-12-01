import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BuildResultParser } from "../../src/steps/build-result.ts";

const PULL_REQUEST_RESULT = {
  kind: "pull-request",
  branch: "factory/FAC-1",
  title: "Add the thing",
  briefPath: ".agents/temp/decision-brief.md",
};

function jsonBlock(value: unknown): string {
  return ["```json", JSON.stringify(value), "```"].join("\n");
}

describe("BuildResultParser.parse", () => {
  it("parses a pull-request result", () => {
    const output = `Work done.\n\n${jsonBlock(PULL_REQUEST_RESULT)}\n`;

    assert.deepEqual(BuildResultParser.parse({ succeeded: true, output }), PULL_REQUEST_RESULT);
  });

  it("parses a too-large result with its suggested split", () => {
    const tooLargeResult = { kind: "too-large", suggestedSplit: "1. Store kudos.\n2. Show kudos." };

    assert.deepEqual(BuildResultParser.parse({ succeeded: true, output: jsonBlock(tooLargeResult) }), tooLargeResult);
  });

  it("parses the last json block when there are several", () => {
    const earlierBlock = jsonBlock({ kind: "pull-request", branch: "draft", title: "Draft", briefPath: "draft.md" });
    const output = `${earlierBlock}\n\nThen the result:\n\n${jsonBlock(PULL_REQUEST_RESULT)}`;

    assert.deepEqual(BuildResultParser.parse({ succeeded: true, output }), PULL_REQUEST_RESULT);
  });
});

describe("BuildResultParser.parse on a failed Build", () => {
  function failureReport(succeeded: boolean, output: string): string {
    const result = BuildResultParser.parse({ succeeded, output });
    assert.equal(result.kind, "failed");
    return result.report;
  }

  it("passes on the failure report the agent returned", () => {
    const output = jsonBlock({ kind: "failed", report: "The tests cannot run without a database." });

    assert.equal(failureReport(true, output), "The tests cannot run without a database.");
  });

  it("fails when there is no json block", () => {
    assert.match(failureReport(true, "No result here."), /no json block/i);
  });

  it("fails when the json block is not valid JSON", () => {
    assert.match(failureReport(true, "```json\n{ not json\n```"), /not valid JSON/i);
  });

  it("fails when the result does not match the schema", () => {
    const output = jsonBlock({ kind: "pull-request", branch: "factory/FAC-1" });

    assert.match(failureReport(true, output), /does not match/i);
  });

  it("fails when briefPath is absolute", () => {
    const output = jsonBlock({ ...PULL_REQUEST_RESULT, briefPath: "/home/runner/.config/secrets.md" });

    assert.match(failureReport(true, output), /briefPath/);
  });

  it("fails when briefPath leaves the repository", () => {
    const output = jsonBlock({ ...PULL_REQUEST_RESULT, briefPath: "notes/../../secrets.md" });

    assert.match(failureReport(true, output), /briefPath/);
  });

  it("fails with the Harness output when the Harness did not succeed", () => {
    const output = `The Harness crashed.\n\n${jsonBlock(PULL_REQUEST_RESULT)}`;

    assert.match(failureReport(false, output), /The Harness crashed\./);
  });
});
