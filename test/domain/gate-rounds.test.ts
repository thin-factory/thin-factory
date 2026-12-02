import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GateRounds, MAX_GATE_ROUNDS } from "../../src/domain/gate-rounds.ts";
import type { BuildOrigin, RunRecord, RunResult } from "../../src/domain/run-record.ts";

class RunRecords {
  static build(endedAt: string, from: BuildOrigin): RunRecord {
    return { step: "build", result: "succeeded", startedAt: endedAt, endedAt, from };
  }

  static gate(endedAt: string, result: RunResult, headSha: string): RunRecord {
    return { step: "gate", result, startedAt: endedAt, endedAt, headSha };
  }
}

const FRESH_BUILD = RunRecords.build("2026-12-02T08:00:00.000Z", "ready");
const FIRST_FAILURE = RunRecords.gate("2026-12-02T09:00:00.000Z", "failed", "head-1");
const FIX_BUILD = RunRecords.build("2026-12-02T10:00:00.000Z", "gate");
const SECOND_FAILURE = RunRecords.gate("2026-12-02T11:00:00.000Z", "failed", "head-2");

describe("GateRounds.failedRounds", () => {
  it("returns no rounds without records", () => {
    assert.deepEqual(GateRounds.failedRounds([]), []);
  });

  it("returns the Gate failures after the latest Build from Ready, oldest first, across fix Builds", () => {
    const records = [SECOND_FAILURE, FIX_BUILD, FIRST_FAILURE, FRESH_BUILD];

    assert.deepEqual(GateRounds.failedRounds(records), [FIRST_FAILURE, SECOND_FAILURE]);
  });

  it("ignores the rounds before the latest Build from Ready", () => {
    const freshBuildAfterOwner = RunRecords.build("2026-12-02T12:00:00.000Z", "ready");
    const failureAfterOwner = RunRecords.gate("2026-12-02T13:00:00.000Z", "failed", "head-3");
    const records = [FRESH_BUILD, FIRST_FAILURE, FIX_BUILD, SECOND_FAILURE, freshBuildAfterOwner, failureAfterOwner];

    assert.deepEqual(GateRounds.failedRounds(records), [failureAfterOwner]);
  });

  it("ignores Gate passes", () => {
    const pass = RunRecords.gate("2026-12-02T11:00:00.000Z", "succeeded", "head-2");

    assert.deepEqual(GateRounds.failedRounds([FRESH_BUILD, FIRST_FAILURE, FIX_BUILD, pass]), [FIRST_FAILURE]);
  });

  it("counts the failures between two Builds as one round", () => {
    const repeatedFailure = RunRecords.gate("2026-12-02T09:30:00.000Z", "failed", "head-1");

    assert.deepEqual(GateRounds.failedRounds([FRESH_BUILD, FIRST_FAILURE, repeatedFailure]), [FIRST_FAILURE]);
  });

  it("counts only failed Gate records as rounds, never failed records of other steps", () => {
    const failedOwnerDecision: RunRecord = { step: "owner-decision", result: "failed", startedAt: "2026-12-02T09:00:00.000Z", endedAt: "2026-12-02T09:00:00.000Z" };
    const laterFailure = RunRecords.gate("2026-12-02T09:30:00.000Z", "failed", "head-1");

    assert.deepEqual(GateRounds.failedRounds([FRESH_BUILD, failedOwnerDecision, laterFailure]), [laterFailure]);
  });

  it("counts a round after each fix Build even when the fix left the head unchanged", () => {
    const failureOnUnchangedHead = RunRecords.gate("2026-12-02T11:00:00.000Z", "failed", "head-1");

    assert.deepEqual(GateRounds.failedRounds([FRESH_BUILD, FIRST_FAILURE, FIX_BUILD, failureOnUnchangedHead]), [FIRST_FAILURE, failureOnUnchangedHead]);
  });
});

describe("GateRounds.exhausted", () => {
  const roundsOnOneHead = (roundCount: number) =>
    Array.from({ length: roundCount }, (_unused, index) => {
      const failure = RunRecords.gate(`2026-12-02T1${String(index)}:30:00.000Z`, "failed", "head-1");
      if (index === 0) return [failure];
      return [RunRecords.build(`2026-12-02T1${String(index)}:00:00.000Z`, "gate"), failure];
    }).flat();

  it("is not exhausted before the last allowed Gate round fails", () => {
    assert.equal(GateRounds.exhausted([FRESH_BUILD, ...roundsOnOneHead(MAX_GATE_ROUNDS - 1)]), false);
  });

  it("is exhausted once the Gate failed the maximum number of rounds", () => {
    assert.equal(MAX_GATE_ROUNDS, 3);
    assert.equal(GateRounds.exhausted([FRESH_BUILD, ...roundsOnOneHead(MAX_GATE_ROUNDS)]), true);
  });
});
