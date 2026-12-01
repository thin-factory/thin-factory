import type { Caps } from "./caps.ts";
import type { RunRecord } from "./run-record.ts";

export interface CapacitySnapshot {
  readonly buildingCount: number;
  readonly inReviewCount: number;
  readonly runRecords: readonly RunRecord[];
  readonly now: Date;
}

export type CapacityVerdict =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: "building" | "in-review" | "builds-today" };

export class BuildCapacity {
  static check(snapshot: CapacitySnapshot, caps: Caps): CapacityVerdict {
    if (snapshot.buildingCount >= caps.maxBuilding) return { allowed: false, reason: "building" };
    if (snapshot.inReviewCount >= caps.maxInReview) return { allowed: false, reason: "in-review" };
    if (BuildCapacity.buildsSinceMidnight(snapshot.runRecords, snapshot.now) >= caps.maxBuildsPerDay) {
      return { allowed: false, reason: "builds-today" };
    }
    return { allowed: true };
  }

  static dayStart(now: Date): Date {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  private static buildsSinceMidnight(records: readonly RunRecord[], now: Date): number {
    const dayStart = BuildCapacity.dayStart(now).getTime();
    const buildsToday = records.filter((record) => {
      const isBuild = record.step === "build";
      const startedToday = Date.parse(record.startedAt) >= dayStart;
      return isBuild && startedToday;
    });
    return buildsToday.length;
  }
}
