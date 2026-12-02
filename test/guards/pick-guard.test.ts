import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PickGuard, type PickCandidate } from "../../src/guards/pick-guard.ts";

class PickCandidates {
  static ready(identifier: string, changes: Partial<PickCandidate> = {}): PickCandidate {
    return { identifier, issueId: `id-${identifier}`, statusName: "Ready", labelNames: [], blockers: [], subIssueCount: 0, ...changes };
  }
}

describe("PickGuard.firstEligible", () => {
  it("picks a Ready Issue that isn't held, blocked or a parent", () => {
    const candidate = PickCandidates.ready("KUD-5");

    const result = PickGuard.firstEligible([candidate]);

    assert.deepEqual(result, { kind: "picked", candidate, rejections: [] });
  });

  it("picks the first eligible Issue in the agent's order", () => {
    const first = PickCandidates.ready("KUD-9");
    const second = PickCandidates.ready("KUD-5");

    const result = PickGuard.firstEligible([first, second]);

    assert.deepEqual(result, { kind: "picked", candidate: first, rejections: [] });
  });

  it("idles when the agent picks nothing", () => {
    const result = PickGuard.firstEligible([]);

    assert.deepEqual(result, { kind: "idle", rejections: [] });
  });

  it("rejects an Issue that isn't Ready, naming its status, and picks the next", () => {
    const building = PickCandidates.ready("KUD-3", { statusName: "Building" });
    const ready = PickCandidates.ready("KUD-5");

    const result = PickGuard.firstEligible([building, ready]);

    assert.deepEqual(result, { kind: "picked", candidate: ready, rejections: [{ identifier: "KUD-3", reason: "not ready (Building)" }] });
  });

  it("rejects a Held Issue and picks the next", () => {
    const held = PickCandidates.ready("KUD-3", { labelNames: ["type:feature", "owner-held"] });
    const ready = PickCandidates.ready("KUD-5", { labelNames: ["type:feature"] });

    const result = PickGuard.firstEligible([held, ready]);

    assert.deepEqual(result, { kind: "picked", candidate: ready, rejections: [{ identifier: "KUD-3", reason: "held" }] });
  });

  it("rejects an Issue with an open Blocker, naming the Blocker", () => {
    const blocked = PickCandidates.ready("KUD-4", { blockers: [{ identifier: "KUD-1", finished: true }, { identifier: "KUD-2", finished: false }] });

    const result = PickGuard.firstEligible([blocked]);

    assert.deepEqual(result, { kind: "idle", rejections: [{ identifier: "KUD-4", reason: "blocked by KUD-2" }] });
  });

  it("picks an Issue whose every Blocker is Done or Canceled", () => {
    const unblocked = PickCandidates.ready("KUD-4", { blockers: [{ identifier: "KUD-1", finished: true }, { identifier: "KUD-2", finished: true }] });

    const result = PickGuard.firstEligible([unblocked]);

    assert.deepEqual(result, { kind: "picked", candidate: unblocked, rejections: [] });
  });

  it("rejects a parent of Sub-Issues", () => {
    const parent = PickCandidates.ready("KUD-6", { subIssueCount: 2 });

    const result = PickGuard.firstEligible([parent]);

    assert.deepEqual(result, { kind: "idle", rejections: [{ identifier: "KUD-6", reason: "parent of Sub-Issues" }] });
  });
});
