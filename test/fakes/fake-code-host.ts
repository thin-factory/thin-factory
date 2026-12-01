import type { CodeHost, PullRequestDraft, PullRequestReference } from "../../src/ports/code-host.ts";

export class FakeCodeHost implements CodeHost {
  readonly openedPullRequests: PullRequestDraft[] = [];

  openPullRequest(draft: PullRequestDraft): Promise<PullRequestReference> {
    this.openedPullRequests.push(draft);
    const number = this.openedPullRequests.length;
    return Promise.resolve({ number, url: `https://code-host.test/pull/${String(number)}` });
  }
}
