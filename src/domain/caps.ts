export interface Caps {
  readonly maxBuilding: number;
  readonly maxInReview: number;
  readonly maxBuildsPerDay: number;
}

export const DEFAULT_CAPS: Caps = { maxBuilding: 1, maxInReview: 3, maxBuildsPerDay: 3 };
