import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BuildCapacity } from "../../src/domain/build-capacity.ts";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";

const UNDER_EVERY_CAP = { buildingCount: 0, inReviewCount: 2 };

describe("BuildCapacity.check", () => {
  it("allows a Build under every cap", () => {
    assert.deepEqual(BuildCapacity.check(UNDER_EVERY_CAP, DEFAULT_CAPS), { allowed: true });
  });

  it("idles at the Building cap", () => {
    const snapshot = { ...UNDER_EVERY_CAP, buildingCount: 1 };

    assert.deepEqual(BuildCapacity.check(snapshot, DEFAULT_CAPS), { allowed: false, reason: "building" });
  });

  it("idles at the In Review cap", () => {
    const snapshot = { ...UNDER_EVERY_CAP, inReviewCount: 3 };

    assert.deepEqual(BuildCapacity.check(snapshot, DEFAULT_CAPS), { allowed: false, reason: "in-review" });
  });

  it("follows the given caps over the defaults", () => {
    const caps = { ...DEFAULT_CAPS, maxBuilding: 2, maxInReview: 5 };

    assert.deepEqual(BuildCapacity.check({ buildingCount: 1, inReviewCount: 4 }, caps), { allowed: true });
  });
});
