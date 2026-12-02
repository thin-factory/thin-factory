import type { FactoryLabel } from "../../src/domain/factory-label.ts";
import type { Issue, IssueStatus } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { IssueRunRecord } from "../../src/domain/run-record.ts";
import type { PullRequestReference } from "../../src/ports/code-host.ts";
import type { RunRecordQuery, Tracker } from "../../src/ports/tracker.ts";

export interface StatusChange {
  readonly issueId: string;
  readonly status: IssueStatus;
}

export interface RecordedComment {
  readonly issueId: string;
  readonly body: string;
}

export interface AddedLabel {
  readonly issueId: string;
  readonly label: FactoryLabel;
}

export interface PullRequestLink {
  readonly issueId: string;
  readonly pullRequest: PullRequestReference;
}

export class FakeTracker implements Tracker {
  readonly statusChanges: StatusChange[] = [];
  readonly addedLabels: AddedLabel[] = [];
  readonly comments: RecordedComment[] = [];
  readonly pullRequestLinks: PullRequestLink[] = [];
  private readonly issues: Map<string, Issue>;

  constructor(issues: readonly Issue[]) {
    this.issues = new Map(issues.map((issue) => [issue.id, issue]));
  }

  issue(issueId: string): Issue {
    const issue = this.issues.get(issueId);
    if (issue === undefined) throw new Error(`FakeTracker has no Issue ${issueId}`);
    return issue;
  }

  listIssues(status: IssueStatus): Promise<Issue[]> {
    return Promise.resolve([...this.issues.values()].filter((issue) => issue.status === status));
  }

  findIssue(identifier: string): Promise<Issue | undefined> {
    return Promise.resolve([...this.issues.values()].find((issue) => issue.identifier === identifier));
  }

  setStatus(issueId: string, status: IssueStatus): Promise<void> {
    this.issues.set(issueId, { ...this.issue(issueId), status });
    this.statusChanges.push({ issueId, status });
    return Promise.resolve();
  }

  addLabel(issueId: string, label: FactoryLabel): Promise<void> {
    this.addedLabels.push({ issueId, label });
    return Promise.resolve();
  }

  comment(issueId: string, body: string): Promise<void> {
    this.comments.push({ issueId, body });
    return Promise.resolve();
  }

  linkPullRequest(issueId: string, pullRequest: PullRequestReference): Promise<void> {
    this.pullRequestLinks.push({ issueId, pullRequest });
    return Promise.resolve();
  }

  listRunRecords(query: RunRecordQuery): Promise<IssueRunRecord[]> {
    const runRecords = this.comments.flatMap((comment) => {
      const record = RunComment.parse(comment.body);
      if (record === undefined) return [];
      return [{ ...record, issueId: comment.issueId }];
    });
    return Promise.resolve(runRecords.filter((record) => FakeTracker.matches(record, query)));
  }

  private static matches(record: IssueRunRecord, query: RunRecordQuery): boolean {
    const { since, issueId } = query;
    const isRecent = since === undefined || Date.parse(record.endedAt) >= since.getTime();
    const isOfIssue = issueId === undefined || record.issueId === issueId;
    return isRecent && isOfIssue;
  }
}
