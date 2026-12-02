import type { CodeHost, PullRequest, PullRequestDraft, PullRequestReference } from "../../src/ports/code-host.ts";

export class FakeCodeHost implements CodeHost {
  readonly openedPullRequests: PullRequestDraft[] = [];
  private readonly pullRequests = new Map<number, PullRequest>();

  openPullRequest(draft: PullRequestDraft): Promise<PullRequestReference> {
    this.openedPullRequests.push(draft);
    const number = this.openedPullRequests.length;
    const url = `https://code-host.test/pull/${String(number)}`;
    this.pullRequests.set(number, { number, url, branch: draft.branch, headSha: `head-of-${draft.branch}`, body: draft.body, state: "open", fromFork: false });
    return Promise.resolve({ number, url });
  }

  readPullRequest(pullRequestNumber: number): Promise<PullRequest> {
    const pullRequest = this.pullRequests.get(pullRequestNumber);
    if (pullRequest === undefined) return Promise.reject(new Error(`FakeCodeHost has no PR #${String(pullRequestNumber)}`));
    return Promise.resolve(pullRequest);
  }
}
