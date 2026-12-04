import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PickGuard } from "../../src/guards/pick-guard.ts";
import type { PickCandidate } from "../../src/tracker/tracker-pick-reader.ts";

class PickCandidates {
  static todo(identifier: string, changes: Partial<PickCandidate> = {}): PickCandidate {
    return { identifier, issueId: `id-${identifier}`, statusName: "Todo", labelNames: [], blockers: [], subIssueCount: 0, ...changes };
  }

  static needsFix(identifier: string): PickCandidate {
    return PickCandidates.todo(identifier, { statusName: "Needs Fix" });
  }
}

describe("PickGuard.firstEligible for the build Step", () => {
  it("picks a Todo Issue that isn't held, blocked or a parent, claiming it into In Progress", () => {
    const candidate = PickCandidates.todo("KUD-5");

    const result = PickGuard.firstEligible([candidate], "build");

    assert.deepEqual(result, { kind: "picked", candidate, claimStatus: "In Progress", rejections: [] });
  });

  it("rejects a Needs Fix Issue, naming its status, and picks the next", () => {
    const needsFix = PickCandidates.needsFix("KUD-7");
    const todo = PickCandidates.todo("KUD-5");

    const result = PickGuard.firstEligible([needsFix, todo], "build");

    assert.deepEqual(result, {
      kind: "picked",
      candidate: todo,
      claimStatus: "In Progress",
      rejections: [{ identifier: "KUD-7", reason: "not in Todo (Needs Fix)" }],
    });
  });

  it("picks the first eligible Issue in the agent's order", () => {
    const first = PickCandidates.todo("KUD-9");
    const second = PickCandidates.todo("KUD-5");

    const result = PickGuard.firstEligible([first, second], "build");

    assert.deepEqual(result, { kind: "picked", candidate: first, claimStatus: "In Progress", rejections: [] });
  });

  it("idles when the agent picks nothing", () => {
    const result = PickGuard.firstEligible([], "build");

    assert.deepEqual(result, { kind: "idle", rejections: [] });
  });

  it("rejects an Issue not in Todo, naming its status, and picks the next", () => {
    const inProgress = PickCandidates.todo("KUD-3", { statusName: "In Progress" });
    const todo = PickCandidates.todo("KUD-5");

    const result = PickGuard.firstEligible([inProgress, todo], "build");

    assert.deepEqual(result, {
      kind: "picked",
      candidate: todo,
      claimStatus: "In Progress",
      rejections: [{ identifier: "KUD-3", reason: "not in Todo (In Progress)" }],
    });
  });

  it("rejects an Issue a fix Build already claimed into Fixing", () => {
    const fixing = PickCandidates.todo("KUD-7", { statusName: "Fixing" });

    const result = PickGuard.firstEligible([fixing], "build");

    assert.deepEqual(result, { kind: "idle", rejections: [{ identifier: "KUD-7", reason: "not in Todo (Fixing)" }] });
  });

  it("rejects a Held Issue and picks the next", () => {
    const held = PickCandidates.todo("KUD-3", { labelNames: ["type:feature", "owner-held"] });
    const todo = PickCandidates.todo("KUD-5", { labelNames: ["type:feature"] });

    const result = PickGuard.firstEligible([held, todo], "build");

    assert.deepEqual(result, { kind: "picked", candidate: todo, claimStatus: "In Progress", rejections: [{ identifier: "KUD-3", reason: "held" }] });
  });

  it("rejects an Issue with an open Blocker, naming the Blocker", () => {
    const blocked = PickCandidates.todo("KUD-4", { blockers: [{ identifier: "KUD-1", finished: true }, { identifier: "KUD-2", finished: false }] });

    const result = PickGuard.firstEligible([blocked], "build");

    assert.deepEqual(result, { kind: "idle", rejections: [{ identifier: "KUD-4", reason: "blocked by KUD-2" }] });
  });

  it("picks an Issue whose every Blocker is Done or Canceled", () => {
    const unblocked = PickCandidates.todo("KUD-4", { blockers: [{ identifier: "KUD-1", finished: true }, { identifier: "KUD-2", finished: true }] });

    const result = PickGuard.firstEligible([unblocked], "build");

    assert.deepEqual(result, { kind: "picked", candidate: unblocked, claimStatus: "In Progress", rejections: [] });
  });

  it("rejects a parent of Sub-Issues", () => {
    const parent = PickCandidates.todo("KUD-6", { subIssueCount: 2 });

    const result = PickGuard.firstEligible([parent], "build");

    assert.deepEqual(result, { kind: "idle", rejections: [{ identifier: "KUD-6", reason: "parent of Sub-Issues" }] });
  });
});

describe("PickGuard.firstEligible for the fix Step", () => {
  it("picks a Needs Fix Issue, claiming it into Fixing", () => {
    const candidate = PickCandidates.needsFix("KUD-7");

    const result = PickGuard.firstEligible([candidate], "fix");

    assert.deepEqual(result, { kind: "picked", candidate, claimStatus: "Fixing", rejections: [] });
  });

  it("rejects a Todo Issue, naming its status, and picks the next", () => {
    const todo = PickCandidates.todo("KUD-5");
    const needsFix = PickCandidates.needsFix("KUD-7");

    const result = PickGuard.firstEligible([todo, needsFix], "fix");

    assert.deepEqual(result, {
      kind: "picked",
      candidate: needsFix,
      claimStatus: "Fixing",
      rejections: [{ identifier: "KUD-5", reason: "not in Needs Fix (Todo)" }],
    });
  });
});

describe("PickGuard.eligible for the build Step", () => {
  it("selects up to slotCount eligible Issues in the agent's order, each claimed into In Progress", () => {
    const first = PickCandidates.todo("KUD-9");
    const second = PickCandidates.todo("KUD-5");
    const third = PickCandidates.todo("KUD-6");

    const selection = PickGuard.eligible([first, second, third], "build", 2);

    assert.deepEqual(selection, {
      picked: [
        { candidate: first, claimStatus: "In Progress" },
        { candidate: second, claimStatus: "In Progress" },
      ],
      rejections: [],
    });
  });

  it("rejects ineligible Issues on the way, naming why, and selects the eligible ones past them", () => {
    const held = PickCandidates.todo("KUD-3", { labelNames: ["owner-held"] });
    const first = PickCandidates.todo("KUD-5");
    const inReview = PickCandidates.todo("KUD-4", { statusName: "In Review" });
    const second = PickCandidates.todo("KUD-6");

    const selection = PickGuard.eligible([held, first, inReview, second], "build", 2);

    assert.deepEqual(selection, {
      picked: [
        { candidate: first, claimStatus: "In Progress" },
        { candidate: second, claimStatus: "In Progress" },
      ],
      rejections: [
        { identifier: "KUD-3", reason: "held" },
        { identifier: "KUD-4", reason: "not in Todo (In Review)" },
      ],
    });
  });

  it("rejects an Issue whose Blocker a running Build holds In Progress", () => {
    const blocked = PickCandidates.todo("KUD-4", { blockers: [{ identifier: "KUD-2", finished: false }] });

    const selection = PickGuard.eligible([blocked], "build", 2);

    assert.deepEqual(selection, { picked: [], rejections: [{ identifier: "KUD-4", reason: "blocked by KUD-2" }] });
  });

  it("rejects an Issue blocked by one it selects in the same call", () => {
    const blocker = PickCandidates.todo("KUD-1");
    const blocked = PickCandidates.todo("KUD-2", { blockers: [{ identifier: "KUD-1", finished: false }] });

    const selection = PickGuard.eligible([blocker, blocked], "build", 2);

    assert.deepEqual(selection, { picked: [{ candidate: blocker, claimStatus: "In Progress" }], rejections: [{ identifier: "KUD-2", reason: "blocked by KUD-1" }] });
  });

  it("selects nothing without a slot", () => {
    const selection = PickGuard.eligible([PickCandidates.todo("KUD-5")], "build", 0);

    assert.deepEqual(selection, { picked: [], rejections: [] });
  });
});
