import type { TrackerIssueClaim } from "./tracker-issue-claim.ts";
import type { TrackerIssueStatusReader } from "./tracker-issue-status-reader.ts";
import type { TrackerPickReader } from "./tracker-pick-reader.ts";
import type { TrackerStatusCounter } from "./tracker-status-counter.ts";

export interface Tracker {
  readonly statusCounter: TrackerStatusCounter;
  readonly pickReader: TrackerPickReader;
  readonly issueClaim: TrackerIssueClaim;
  readonly issueStatusReader: TrackerIssueStatusReader;
}

export type TrackerResult =
  | { readonly configured: true; readonly tracker: Tracker }
  | { readonly configured: false; readonly missingSettings: readonly string[] };
