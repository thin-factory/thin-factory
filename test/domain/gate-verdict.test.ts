import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GateVerdict } from "../../src/domain/gate-verdict.ts";
import type { RunRecord, RunResult } from "../../src/domain/run-record.ts";

const HEAD_SHA = "head-2";

class RunRecords {
  static gate(endedAt: string, result: RunResult, headSha: string): RunRecord {
    return { step: "gate", result, startedAt: endedAt, endedAt, headSha };
  }
}

describe("GateVerdict.passedFor", () => {
  it("passes a head SHA whose Gate passed", () => {
    assert.equal(GateVerdict.passedFor([RunRecords.gate("2026-12-02T10:00:00.000Z", "succeeded", HEAD_SHA)], HEAD_SHA), true);
  });

  it("does not pass a head SHA without a Gate record", () => {
    assert.equal(GateVerdict.passedFor([], HEAD_SHA), false);
  });

  it("does not pass a head SHA when only an earlier head passed the Gate", () => {
    const records = [RunRecords.gate("2026-12-02T10:00:00.000Z", "succeeded", "head-1"), RunRecords.gate("2026-12-02T11:00:00.000Z", "failed", HEAD_SHA)];

    assert.equal(GateVerdict.passedFor(records, HEAD_SHA), false);
  });

  it("follows the latest Gate record of the head SHA, whatever the list order", () => {
    const passed = RunRecords.gate("2026-12-02T10:00:00.000Z", "succeeded", HEAD_SHA);
    const failedLater = RunRecords.gate("2026-12-02T11:00:00.000Z", "failed", HEAD_SHA);
    const passedAgain = RunRecords.gate("2026-12-02T12:00:00.000Z", "succeeded", HEAD_SHA);

    assert.equal(GateVerdict.passedFor([failedLater, passed], HEAD_SHA), false);
    assert.equal(GateVerdict.passedFor([passedAgain, failedLater, passed], HEAD_SHA), true);
  });

  it("ignores records of other steps on the head SHA", () => {
    const build: RunRecord = { step: "build", result: "succeeded", startedAt: "2026-12-02T12:00:00.000Z", endedAt: "2026-12-02T12:00:00.000Z", headSha: HEAD_SHA };

    assert.equal(GateVerdict.passedFor([RunRecords.gate("2026-12-02T11:00:00.000Z", "failed", HEAD_SHA), build], HEAD_SHA), false);
  });
});
