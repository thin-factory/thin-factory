export const ISSUE_STATUSES = ["Idea", "Backlog", "Ready", "Building", "In Review", "Done", "Canceled"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_PRIORITIES = ["urgent", "high", "medium", "low", "none"] as const;
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

export interface IssueBlocker {
  readonly id: string;
  readonly status: IssueStatus;
}

export interface Issue {
  readonly id: string;
  readonly identifier: string;
  readonly title: string;
  readonly description: string;
  readonly status: IssueStatus;
  readonly priority: IssuePriority;
  readonly rank: number;
  readonly held: boolean;
  readonly needsOwner: boolean;
  readonly blockers: readonly IssueBlocker[];
}
