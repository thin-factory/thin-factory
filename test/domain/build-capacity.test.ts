import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BuildCapacity } from "../../src/domain/build-capacity.ts";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { RunRecord } from "../../src/domain/run-record.ts";

const NOW = new Date("2026-12-02T15:00:00.000Z");
const UNDER_EVERY_CAP = { buildingCount: 0, inReviewCount: 2, runRecords: [], now: NOW };

function buildRecord(startedAt: string, result: RunRecord["result"] = "succeeded"): RunRecord {
  return { step: "build", result, startedAt, endedAt: startedAt, from: "ready" };
}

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

    assert.deepEqual(BuildCapacity.check({ ...UNDER_EVERY_CAP, buildingCount: 1, inReviewCount: 4 }, caps), { allowed: true });
  });

  it("idles once the Builds started since UTC midnight reach the daily cap", () => {
    const runRecords = ["2026-12-02T00:00:00.000Z", "2026-12-02T08:00:00.000Z", "2026-12-02T14:59:00.000Z"].map((startedAt) => buildRecord(startedAt));

    assert.deepEqual(BuildCapacity.check({ ...UNDER_EVERY_CAP, runRecords }, DEFAULT_CAPS), { allowed: false, reason: "builds-today" });
  });

  it("does not count Builds started before UTC midnight", () => {
    const runRecords = ["2026-12-01T23:59:59.999Z", "2026-12-02T08:00:00.000Z", "2026-12-02T09:00:00.000Z"].map((startedAt) => buildRecord(startedAt));

    assert.deepEqual(BuildCapacity.check({ ...UNDER_EVERY_CAP, runRecords }, DEFAULT_CAPS), { allowed: true });
  });

  it("counts failed Builds", () => {
    const runRecords = [buildRecord("2026-12-02T08:00:00.000Z", "failed"), buildRecord("2026-12-02T09:00:00.000Z"), buildRecord("2026-12-02T10:00:00.000Z", "failed")];

    assert.deepEqual(BuildCapacity.check({ ...UNDER_EVERY_CAP, runRecords }, DEFAULT_CAPS), { allowed: false, reason: "builds-today" });
  });
  it("does not count Gate records toward the daily cap, while counting the Builds beside them", () => {
    const gateRecord: RunRecord = { step: "gate", result: "failed", startedAt: "2026-12-02T09:30:00.000Z", endedAt: "2026-12-02T09:40:00.000Z" };
    const builds = ["2026-12-02T08:00:00.000Z", "2026-12-02T09:00:00.000Z"].map((startedAt) => buildRecord(startedAt));

    assert.deepEqual(BuildCapacity.check({ ...UNDER_EVERY_CAP, runRecords: [...builds, gateRecord] }, DEFAULT_CAPS), { allowed: true });
    assert.deepEqual(BuildCapacity.check({ ...UNDER_EVERY_CAP, runRecords: [...builds, gateRecord, buildRecord("2026-12-02T10:00:00.000Z")] }, DEFAULT_CAPS), {
      allowed: false,
      reason: "builds-today",
    });
  });
});

describe("BuildCapacity.dayStart", () => {
  it("is UTC midnight of the given time", () => {
    assert.deepEqual(BuildCapacity.dayStart(NOW), new Date("2026-12-02T00:00:00.000Z"));
  });
});
