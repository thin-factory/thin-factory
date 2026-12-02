import { FactoryBranch } from "../../src/domain/factory-branch.ts";
import type { CheckSummary, CodeHost, PullRequest, PullRequestDraft, PullRequestReference } from "../../src/ports/code-host.ts";

export interface CheckRead {
  readonly headSha: string;
  readonly ciWorkflow: string;
}

export class FakeCodeHost implements CodeHost {
  readonly openedPullRequests: PullRequestDraft[] = [];
  readonly checkReads: CheckRead[] = [];
  private readonly pullRequests = new Map<number, PullRequest>();
  private readonly checks = new Map<string, CheckSummary>();

  openPullRequest(draft: PullRequestDraft): Promise<PullRequestReference> {
    this.openedPullRequests.push(draft);
    const number = this.openedPullRequests.length;
    const url = `https://code-host.test/pull/${String(number)}`;
    this.pullRequests.set(number, { number, url, branch: draft.branch, headSha: `head-of-${draft.branch}`, body: draft.body, state: "open", fromFork: false });
    return Promise.resolve({ number, url });
  }

  addPullRequest(pullRequest: PullRequest): void {
    this.pullRequests.set(pullRequest.number, pullRequest);
  }

  setChecks(headSha: string, checks: CheckSummary): void {
    this.checks.set(headSha, checks);
  }

  readPullRequest(pullRequestNumber: number): Promise<PullRequest> {
    const pullRequest = this.pullRequests.get(pullRequestNumber);
    if (pullRequest === undefined) return Promise.reject(new Error(`FakeCodeHost has no PR #${String(pullRequestNumber)}`));
    return Promise.resolve(pullRequest);
  }

  listOpenFactoryPullRequests(): Promise<PullRequest[]> {
    const pullRequests = [...this.pullRequests.values()];
    return Promise.resolve(
      pullRequests.filter((pullRequest) => pullRequest.state === "open" && !pullRequest.fromFork && FactoryBranch.issueIdentifier(pullRequest.branch) !== undefined),
    );
  }

  readChecks(headSha: string, ciWorkflow: string): Promise<CheckSummary> {
    this.checkReads.push({ headSha, ciWorkflow });
    return Promise.resolve(this.checks.get(headSha) ?? { state: "pending", summary: `The CI workflow ${ciWorkflow} has not run on ${headSha} yet.` });
  }
}
