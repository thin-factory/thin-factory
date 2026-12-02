export interface PullRequestReference {
  readonly number: number;
  readonly url: string;
}

export interface PullRequestDraft {
  readonly branch: string;
  readonly title: string;
  readonly body: string;
  readonly branchSource: string;
}

export type PullRequestState = "open" | "closed" | "merged";

export interface PullRequest extends PullRequestReference {
  readonly branch: string;
  readonly headSha: string;
  readonly body: string;
  readonly state: PullRequestState;
  readonly fromFork: boolean;
}

export interface CodeHost {
  openPullRequest(draft: PullRequestDraft): Promise<PullRequestReference>;
  readPullRequest(pullRequestNumber: number): Promise<PullRequest>;
}
