import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PickGuard, type PickCandidate } from "../../src/guards/pick-guard.ts";

class PickCandidates {
  static ready(identifier: string, changes: Partial<PickCandidate> = {}): PickCandidate {
    return { identifier, issueId: `id-${identifier}`, statusName: "Ready", labelNames: [], ...changes };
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
});
