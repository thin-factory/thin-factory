import type { Issue, IssueStatus } from "../../src/domain/issue.ts";
import type { PullRequestReference } from "../../src/ports/code-host.ts";
import type { Tracker } from "../../src/ports/tracker.ts";

export interface StatusChange {
  readonly issueId: string;
  readonly status: IssueStatus;
}

export interface PullRequestLink {
  readonly issueId: string;
  readonly pullRequest: PullRequestReference;
}

export class FakeTracker implements Tracker {
  readonly statusChanges: StatusChange[] = [];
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

  setStatus(issueId: string, status: IssueStatus): Promise<void> {
    this.issues.set(issueId, { ...this.issue(issueId), status });
    this.statusChanges.push({ issueId, status });
    return Promise.resolve();
  }

  linkPullRequest(issueId: string, pullRequest: PullRequestReference): Promise<void> {
    this.pullRequestLinks.push({ issueId, pullRequest });
    return Promise.resolve();
  }
}
