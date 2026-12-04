export interface BlockerSnapshot {
  readonly identifier: string;
  readonly finished: boolean;
}

export interface PickCandidate {
  readonly identifier: string;
  readonly issueId: string;
  readonly statusName: string;
  readonly labelNames: readonly string[];
  readonly blockers: readonly BlockerSnapshot[];
  readonly subIssueCount: number;
}

export interface TrackerPickReader {
  read(identifiers: readonly string[]): Promise<readonly PickCandidate[]>;
}
