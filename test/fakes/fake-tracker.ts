import type { FactoryLabel } from "../../src/domain/factory-label.ts";
import type { Issue, IssueStatus } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { IssueRunRecord } from "../../src/domain/run-record.ts";
import type { IssueFieldWrites } from "../../src/domain/triage-proposal.ts";
import type { PullRequestReference } from "../../src/ports/code-host.ts";
import type { IssueComment, RunRecordQuery, Tracker, TrackerSetup } from "../../src/ports/tracker.ts";

export interface StatusChange {
  readonly issueId: string;
  readonly status: IssueStatus;
}

export interface FieldUpdate {
  readonly issueId: string;
  readonly fields: IssueFieldWrites;
}

export interface RecordedComment {
  readonly issueId: string;
  readonly body: string;
}

export interface AddedLabel {
  readonly issueId: string;
  readonly label: string;
}

export interface PullRequestLink {
  readonly issueId: string;
  readonly pullRequest: PullRequestReference;
}

interface CommentOnIssue extends IssueComment {
  readonly issueId: string;
}

export class FakeTracker implements Tracker {
  private static readonly FIRST_COMMENT_TIME = Date.parse("2026-12-02T00:00:00.000Z");
  private static readonly COMMENT_INTERVAL_MILLISECONDS = 1000;
  private static readonly HELD_LABEL: FactoryLabel = "owner-held";
  private static readonly NEEDS_OWNER_LABEL: FactoryLabel = "needs-owner";

  readonly statusChanges: StatusChange[] = [];
  readonly fieldUpdates: FieldUpdate[] = [];
  readonly addedLabels: AddedLabel[] = [];
  readonly comments: RecordedComment[] = [];
  readonly pullRequestLinks: PullRequestLink[] = [];
  missingStatuses: IssueStatus[] = [];
  missingLabels: FactoryLabel[] = [];
  private readonly issues: Map<string, Issue>;
  private readonly issueComments: CommentOnIssue[] = [];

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

  updateFields(issueId: string, fields: IssueFieldWrites): Promise<void> {
    this.issues.set(issueId, { ...this.issue(issueId), ...fields });
    this.fieldUpdates.push({ issueId, fields });
    return Promise.resolve();
  }

  setRank(issueId: string, rank: number): Promise<void> {
    this.issues.set(issueId, { ...this.issue(issueId), rank });
    return Promise.resolve();
  }

  async addLabel(issueId: string, label: FactoryLabel): Promise<void> {
    await this.addLabels(issueId, [label]);
  }

  addLabels(issueId: string, labels: readonly string[]): Promise<string[]> {
    const issue = this.issue(issueId);
    const held = issue.held || labels.includes(FakeTracker.HELD_LABEL);
    const needsOwner = issue.needsOwner || labels.includes(FakeTracker.NEEDS_OWNER_LABEL);
    this.issues.set(issueId, { ...issue, held, needsOwner });
    this.addedLabels.push(...labels.map((label) => ({ issueId, label })));
    return Promise.resolve([]);
  }

  comment(issueId: string, body: string): Promise<void> {
    this.comments.push({ issueId, body });
    const createdAt = new Date(FakeTracker.FIRST_COMMENT_TIME + this.issueComments.length * FakeTracker.COMMENT_INTERVAL_MILLISECONDS).toISOString();
    this.issueComments.push({ issueId, body, createdAt });
    return Promise.resolve();
  }

  addHumanComment(issueId: string, comment: IssueComment): void {
    this.issueComments.push({ issueId, ...comment });
  }

  listComments(issueId: string): Promise<IssueComment[]> {
    const commentsOnIssue = this.issueComments.filter((comment) => comment.issueId === issueId);
    return Promise.resolve(commentsOnIssue.map(({ body, createdAt }) => ({ body, createdAt })));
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

  ensureStatuses(): Promise<TrackerSetup<IssueStatus>> {
    const created = this.missingStatuses;
    this.missingStatuses = [];
    return Promise.resolve({ created });
  }

  ensureLabels(): Promise<TrackerSetup<FactoryLabel>> {
    const created = this.missingLabels;
    this.missingLabels = [];
    return Promise.resolve({ created });
  }

  private static matches(record: IssueRunRecord, query: RunRecordQuery): boolean {
    const { since, issueId } = query;
    const isRecent = since === undefined || Date.parse(record.endedAt) >= since.getTime();
    const isOfIssue = issueId === undefined || record.issueId === issueId;
    return isRecent && isOfIssue;
  }
}
