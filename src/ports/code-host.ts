export interface PullRequestReference {
  readonly number: number;
  readonly url: string;
}

export interface PullRequestDraft {
  readonly branch: string;
  readonly title: string;
  readonly body: string;
  readonly workingDirectory: string;
}

export interface CodeHost {
  openPullRequest(draft: PullRequestDraft): Promise<PullRequestReference>;
}
