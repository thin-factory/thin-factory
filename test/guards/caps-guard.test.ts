import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CapsGuard, type CapsSnapshot } from "../../src/guards/caps-guard.ts";
import type { CapsConfig } from "../../src/project-config/project-config.ts";

const CAPS: CapsConfig = { maxBuilding: 1, maxInReview: 3, maxBuildsPerDay: 3, maxGateRounds: 3, maxFixing: 1, maxFixBuildsPerDay: 10 };

const BELOW_EVERY_CAP: CapsSnapshot = { inProgressCount: 0, fixingCount: 0, inReviewCount: 2, buildsStartedToday: 2, fixBuildsStartedToday: 0 };

describe("CapsGuard.beforePick for the build Step", () => {
  it("passes below max_in_review and max_builds_per_day", () => {
    assert.deepEqual(CapsGuard.beforePick(BELOW_EVERY_CAP, CAPS, "build"), { kind: "within" });
  });

  it("idles at max_in_review, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inReviewCount: 3 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS, "build"), { kind: "idle", reason: "max_in_review reached (3/3)" });
  });

  it("idles at max_builds_per_day, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, buildsStartedToday: 4 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS, "build"), { kind: "idle", reason: "max_builds_per_day reached (4/3)" });
  });

  it("ignores fix Builds started today", () => {
    const snapshot = { ...BELOW_EVERY_CAP, buildsStartedToday: 2, fixBuildsStartedToday: 3 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS, "build"), { kind: "within" });
  });

  it("leaves In Progress Issues to the check after the pick call, which may return them as Orphaned Builds", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 1 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS, "build"), { kind: "within" });
  });

  it("idles at a max_building of 0, naming the cap, so no Build starts", () => {
    const capsWithoutBuilds = { ...CAPS, maxBuilding: 0 };

    assert.deepEqual(CapsGuard.beforePick(BELOW_EVERY_CAP, capsWithoutBuilds, "build"), { kind: "idle", reason: "max_building reached (0/0)" });
  });
});

describe("CapsGuard.afterPick for the build Step", () => {
  it("passes below max_building", () => {
    assert.deepEqual(CapsGuard.afterPick(BELOW_EVERY_CAP, CAPS, "build"), { kind: "within" });
  });

  it("idles at max_building, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 1, inReviewCount: 0 };

    assert.deepEqual(CapsGuard.afterPick(snapshot, CAPS, "build"), { kind: "idle", reason: "max_building reached (1/1)" });
  });

  it("ignores Issues in Fixing", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 0, fixingCount: 1 };

    assert.deepEqual(CapsGuard.afterPick(snapshot, CAPS, "build"), { kind: "within" });
  });

  it("idles at max_in_review, counting In Progress Issues, which end In Review", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 1, inReviewCount: 2 };

    assert.deepEqual(CapsGuard.afterPick(snapshot, { ...CAPS, maxBuilding: 2 }, "build"), { kind: "idle", reason: "max_in_review reached (3/3)" });
  });

  it("idles at max_builds_per_day, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, buildsStartedToday: 3 };

    assert.deepEqual(CapsGuard.afterPick(snapshot, CAPS, "build"), { kind: "idle", reason: "max_builds_per_day reached (3/3)" });
  });
});

describe("CapsGuard.afterPick for the fix Step", () => {
  it("idles at max_fixing, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, fixingCount: 1 };

    assert.deepEqual(CapsGuard.afterPick(snapshot, CAPS, "fix"), { kind: "idle", reason: "max_fixing reached (1/1)" });
  });

  it("ignores max_building", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 1 };

    assert.deepEqual(CapsGuard.afterPick(snapshot, CAPS, "fix"), { kind: "within" });
  });
});

describe("CapsGuard.beforePick for the fix Step", () => {
  it("idles at max_fix_builds_per_day, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, fixBuildsStartedToday: 10 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS, "fix"), { kind: "idle", reason: "max_fix_builds_per_day reached (10/10)" });
  });

  it("idles at a max_fix_builds_per_day of 0, so no fix Build starts", () => {
    const capsWithoutFixBuilds = { ...CAPS, maxFixBuildsPerDay: 0 };

    assert.deepEqual(CapsGuard.beforePick(BELOW_EVERY_CAP, capsWithoutFixBuilds, "fix"), { kind: "idle", reason: "max_fix_builds_per_day reached (0/0)" });
  });

  it("ignores max_in_review and max_builds_per_day at their limits", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inReviewCount: 3, buildsStartedToday: 3 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS, "fix"), { kind: "within" });
  });
});

describe("CapsGuard.beforeClaimingNamedIssue", () => {
  it("passes below max_in_review, max_builds_per_day and max_building", () => {
    assert.deepEqual(CapsGuard.beforeClaimingNamedIssue(BELOW_EVERY_CAP, CAPS), { kind: "within" });
  });

  it("idles at max_in_review, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inReviewCount: 3 };

    assert.deepEqual(CapsGuard.beforeClaimingNamedIssue(snapshot, CAPS), { kind: "idle", reason: "max_in_review reached (3/3)" });
  });

  it("idles at max_builds_per_day, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, buildsStartedToday: 3 };

    assert.deepEqual(CapsGuard.beforeClaimingNamedIssue(snapshot, CAPS), { kind: "idle", reason: "max_builds_per_day reached (3/3)" });
  });

  it("idles at max_building, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 1, inReviewCount: 0 };

    assert.deepEqual(CapsGuard.beforeClaimingNamedIssue(snapshot, CAPS), { kind: "idle", reason: "max_building reached (1/1)" });
  });

  it("idles at max_in_review, counting In Progress Issues, which end In Review", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 1, inReviewCount: 2 };

    assert.deepEqual(CapsGuard.beforeClaimingNamedIssue(snapshot, { ...CAPS, maxBuilding: 2 }), { kind: "idle", reason: "max_in_review reached (3/3)" });
  });
});

describe("CapsGuard.freeBuildSlots", () => {
  const ROOMY_CAPS = { ...CAPS, maxBuilding: 3, maxInReview: 5, maxBuildsPerDay: 6 };

  it("leaves a slot per Build max_building still allows when it is the tightest cap", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 1, inReviewCount: 0, buildsStartedToday: 0 };

    assert.equal(CapsGuard.freeBuildSlots(snapshot, ROOMY_CAPS), 2);
  });

  it("leaves only the room max_in_review has after In Review and In Progress Issues", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 1, inReviewCount: 3, buildsStartedToday: 0 };

    assert.equal(CapsGuard.freeBuildSlots(snapshot, ROOMY_CAPS), 1);
  });

  it("leaves only the Builds max_builds_per_day still allows today", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 0, inReviewCount: 0, buildsStartedToday: 5 };

    assert.equal(CapsGuard.freeBuildSlots(snapshot, ROOMY_CAPS), 1);
  });

  it("leaves no slot, never fewer, past a cap", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inProgressCount: 0, inReviewCount: 0, buildsStartedToday: 8 };

    assert.equal(CapsGuard.freeBuildSlots(snapshot, ROOMY_CAPS), 0);
  });

  it("leaves no slot at a max_building of 0", () => {
    assert.equal(CapsGuard.freeBuildSlots({ ...BELOW_EVERY_CAP, inReviewCount: 0, buildsStartedToday: 0 }, { ...ROOMY_CAPS, maxBuilding: 0 }), 0);
  });
});
