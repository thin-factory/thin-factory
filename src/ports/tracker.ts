import type { Issue, IssueStatus } from "../domain/issue.ts";
import type { PullRequestReference } from "./code-host.ts";

export interface Tracker {
  listIssues(status: IssueStatus): Promise<Issue[]>;
  setStatus(issueId: string, status: IssueStatus): Promise<void>;
  comment(issueId: string, body: string): Promise<void>;
  linkPullRequest(issueId: string, pullRequest: PullRequestReference): Promise<void>;
}
