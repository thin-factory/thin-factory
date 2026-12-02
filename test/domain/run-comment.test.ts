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

describe("RunComment.parse", () => {
  it("round-trips a formatted record", () => {
    assert.deepEqual(RunComment.parse(RunComment.format(BUILD_RECORD, "Opened PR #7.")), BUILD_RECORD);
  });

  it("round-trips a record without optional fields", () => {
    const minimalRecord: RunRecord = {
      step: "build",
      result: "failed",
      startedAt: RECORD_WITHOUT_RUN_LINK.startedAt,
      endedAt: RECORD_WITHOUT_RUN_LINK.endedAt,
    };

    assert.deepEqual(RunComment.parse(RunComment.format(minimalRecord)), minimalRecord);
  });

  it("round-trips a run link that contains the marker's closing", () => {
    const record: RunRecord = { ...BUILD_RECORD, runLink: "https://ci.test/runs/1?note=-->" };

    assert.deepEqual(RunComment.parse(RunComment.format(record)), record);
  });

  it("round-trips a Gate record with its head SHA and a report that contains the marker's closing", () => {
    const gateRecord: RunRecord = {
      step: "gate",
      result: "failed",
      startedAt: RECORD_WITHOUT_RUN_LINK.startedAt,
      endedAt: RECORD_WITHOUT_RUN_LINK.endedAt,
      headSha: "head-sha-1",
      report: "The PR description has no before and after. -->",
    };

    assert.deepEqual(RunComment.parse(RunComment.format(gateRecord)), gateRecord);
  });

  it("returns undefined for a comment without a marker", () => {
    assert.equal(RunComment.parse("Looks good to me."), undefined);
  });

  it("returns undefined for a marker that holds no RunRecord", () => {
    assert.equal(RunComment.parse('<!-- factory-run {"step":"deploy"} -->'), undefined);
  });
});
