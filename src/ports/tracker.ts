import type { FactoryLabel } from "../domain/factory-label.ts";
import type { Issue, IssueStatus } from "../domain/issue.ts";
import type { IssueRunRecord } from "../domain/run-record.ts";
import type { IssueFieldWrites } from "../domain/triage-proposal.ts";
import type { PullRequestReference } from "./code-host.ts";

export interface RunRecordQuery {
  readonly since?: Date;
  readonly issueId?: string;
}

export interface IssueComment {
  readonly body: string;
  readonly createdAt: string;
}

export interface TrackerSetup<Created> {
  readonly created: readonly Created[];
}

export interface Tracker {
  listIssues(status: IssueStatus): Promise<Issue[]>;
  findIssue(identifier: string): Promise<Issue | undefined>;
  setStatus(issueId: string, status: IssueStatus): Promise<void>;
  updateFields(issueId: string, fields: IssueFieldWrites): Promise<void>;
  addLabel(issueId: string, label: FactoryLabel): Promise<void>;
  addLabels(issueId: string, labels: readonly string[]): Promise<string[]>;
  setRank(issueId: string, rank: number): Promise<void>;
  comment(issueId: string, body: string): Promise<void>;
  listComments(issueId: string): Promise<IssueComment[]>;
  linkPullRequest(issueId: string, pullRequest: PullRequestReference): Promise<void>;
  listRunRecords(query: RunRecordQuery): Promise<IssueRunRecord[]>;
  ensureStatuses(): Promise<TrackerSetup<IssueStatus>>;
  ensureLabels(): Promise<TrackerSetup<FactoryLabel>>;
}
