import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GateRoundGuard } from "../../src/guards/gate-round-guard.ts";

const MAX_GATE_ROUNDS = 3;

describe("GateRoundGuard.assess", () => {
  it("gives round 1 in normal mode with no failed rounds", () => {
    assert.deepEqual(GateRoundGuard.assess(0, MAX_GATE_ROUNDS), { round: 1, maxGateRounds: 3, mode: "normal" });
  });

  it("gives round 2 in normal mode after one failed round", () => {
    assert.deepEqual(GateRoundGuard.assess(1, MAX_GATE_ROUNDS), { round: 2, maxGateRounds: 3, mode: "normal" });
  });

  it("gives the last round in final mode after max_gate_rounds - 1 failed rounds", () => {
    assert.deepEqual(GateRoundGuard.assess(2, MAX_GATE_ROUNDS), { round: 3, maxGateRounds: 3, mode: "final" });
  });

  it("is exhausted once max_gate_rounds rounds failed", () => {
    assert.deepEqual(GateRoundGuard.assess(3, MAX_GATE_ROUNDS), { round: 4, maxGateRounds: 3, mode: "exhausted" });
  });

  it("stays exhausted past max_gate_rounds failed rounds", () => {
    assert.deepEqual(GateRoundGuard.assess(5, MAX_GATE_ROUNDS), { round: 6, maxGateRounds: 3, mode: "exhausted" });
  });

  it("makes the first round final when max_gate_rounds is 1", () => {
    assert.deepEqual(GateRoundGuard.assess(0, 1), { round: 1, maxGateRounds: 1, mode: "final" });
  });
});
