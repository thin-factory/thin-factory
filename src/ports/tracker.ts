import type { Issue, IssueStatus } from "../domain/issue.ts";
import type { IssueRunRecord } from "../domain/run-record.ts";
import type { PullRequestReference } from "./code-host.ts";

export interface RunRecordQuery {
  readonly since: Date;
}

export interface Tracker {
  listIssues(status: IssueStatus): Promise<Issue[]>;
  setStatus(issueId: string, status: IssueStatus): Promise<void>;
  comment(issueId: string, body: string): Promise<void>;
  linkPullRequest(issueId: string, pullRequest: PullRequestReference): Promise<void>;
  listRunRecords(query: RunRecordQuery): Promise<IssueRunRecord[]>;
}
