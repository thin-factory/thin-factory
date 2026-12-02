import type { IssuePriority } from "./issue.ts";

export interface IssueFieldWrites {
  readonly title?: string;
  readonly description?: string;
  readonly priority?: IssuePriority;
}

export interface TriageProposal {
  readonly issueId: string;
  readonly fieldWrites: IssueFieldWrites;
  readonly labels: readonly string[];
  readonly rank?: number;
  readonly ready: boolean;
  readonly suggestion?: string;
}
