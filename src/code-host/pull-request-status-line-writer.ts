export interface PullRequestStatusLineWriter {
  write(pullRequestNumber: number, text: string): Promise<void>;
}
