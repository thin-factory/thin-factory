import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CapsGuard, type CapsSnapshot } from "../../src/guards/caps-guard.ts";
import type { CapsConfig } from "../../src/project-config/project-config.ts";

const CAPS: CapsConfig = { maxBuilding: 1, maxInReview: 3, maxBuildsPerDay: 3, maxGateRounds: 3, maxFixing: 1 };

const BELOW_EVERY_CAP: CapsSnapshot = { buildingCount: 0, fixingCount: 0, inReviewCount: 2, buildsStartedToday: 2 };

describe("CapsGuard.beforePick", () => {
  it("passes below max_in_review and max_builds_per_day", () => {
    assert.deepEqual(CapsGuard.beforePick(BELOW_EVERY_CAP, CAPS), { kind: "within" });
  });

  it("idles at max_in_review, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, inReviewCount: 3 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS), { kind: "idle", reason: "max_in_review reached (3/3)" });
  });

  it("idles at max_builds_per_day, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, buildsStartedToday: 4 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS), { kind: "idle", reason: "max_builds_per_day reached (4/3)" });
  });

  it("leaves max_building to the check after the pick call", () => {
    const snapshot = { ...BELOW_EVERY_CAP, buildingCount: 1 };

    assert.deepEqual(CapsGuard.beforePick(snapshot, CAPS), { kind: "within" });
  });
});

describe("CapsGuard.afterPick", () => {
  it("passes below max_building", () => {
    assert.deepEqual(CapsGuard.afterPick(BELOW_EVERY_CAP, CAPS), { kind: "within" });
  });

  it("idles at max_building, naming the cap and its counts", () => {
    const snapshot = { ...BELOW_EVERY_CAP, buildingCount: 1 };

    assert.deepEqual(CapsGuard.afterPick(snapshot, CAPS), { kind: "idle", reason: "max_building reached (1/1)" });
  });
});
