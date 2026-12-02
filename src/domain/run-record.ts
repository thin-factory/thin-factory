export const STEP_NAMES = ["triage", "build", "gate", "owner-decision", "main-moved"] as const;
export type StepName = (typeof STEP_NAMES)[number];

export const RUN_RESULTS = ["succeeded", "failed"] as const;
export type RunResult = (typeof RUN_RESULTS)[number];

export const BUILD_ORIGINS = ["ready", "gate"] as const;
export type BuildOrigin = (typeof BUILD_ORIGINS)[number];

export interface RunRecord {
  readonly step: StepName;
  readonly result: RunResult;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly runLink?: string;
  readonly from?: BuildOrigin;
  readonly headSha?: string;
  readonly report?: string;
}

export interface IssueRunRecord extends RunRecord {
  readonly issueId: string;
}
