import type { Caps } from "./caps.ts";

export interface CapacitySnapshot {
  readonly buildingCount: number;
  readonly inReviewCount: number;
}

export type CapacityVerdict = { readonly allowed: true } | { readonly allowed: false; readonly reason: "building" | "in-review" };

export class BuildCapacity {
  static check(snapshot: CapacitySnapshot, caps: Caps): CapacityVerdict {
    if (snapshot.buildingCount >= caps.maxBuilding) return { allowed: false, reason: "building" };
    if (snapshot.inReviewCount >= caps.maxInReview) return { allowed: false, reason: "in-review" };
    return { allowed: true };
  }
}
