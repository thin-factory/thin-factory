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

  it("parses the last json block when there are several", () => {
    const earlierBlock = jsonBlock({ kind: "pull-request", branch: "draft", title: "Draft", briefPath: "draft.md" });
    const output = `${earlierBlock}\n\nThen the result:\n\n${jsonBlock(PULL_REQUEST_RESULT)}`;

    assert.deepEqual(BuildResultParser.parse({ succeeded: true, output }), PULL_REQUEST_RESULT);
  });
});
