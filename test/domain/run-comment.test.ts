import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { RunRecord } from "../../src/domain/run-record.ts";

const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/42";

const RECORD_WITHOUT_RUN_LINK: RunRecord = {
  step: "build",
  result: "succeeded",
  startedAt: "2026-12-02T09:00:00.000Z",
  endedAt: "2026-12-02T09:20:00.000Z",
  from: "ready",
};

const BUILD_RECORD: RunRecord = { ...RECORD_WITHOUT_RUN_LINK, runLink: RUN_LINK };

function readableText(body: string): string {
  const markerStart = body.indexOf("<!-- factory-run");
  assert.notEqual(markerStart, -1);
  return body.slice(0, markerStart).trim();
}

describe("RunComment.format", () => {
  it("states the step, start, end, result and run link as readable text", () => {
    assert.equal(
      readableText(RunComment.format(BUILD_RECORD)),
      [
        "Factory build succeeded.",
        "",
        `- Started: ${BUILD_RECORD.startedAt}`,
        `- Ended: ${BUILD_RECORD.endedAt}`,
        `- Run: ${RUN_LINK}`,
      ].join("\n"),
    );
  });

  it("leaves the run link out when there is none", () => {
    assert.doesNotMatch(readableText(RunComment.format(RECORD_WITHOUT_RUN_LINK)), /Run:/);
  });

  it("adds the detail as readable text", () => {
    assert.match(readableText(RunComment.format(BUILD_RECORD, "Opened PR #7.")), /\n\nOpened PR #7\.$/);
  });

  it("ends with the factory-run marker", () => {
    assert.match(RunComment.format(BUILD_RECORD), /<!-- factory-run \{.*\} -->$/);
  });
});
