export interface PullRequestReference {
  readonly number: number;
  readonly url: string;
}

export interface BranchPush {
  readonly branch: string;
  readonly branchSource: string;
}

export interface PullRequestDescription {
  readonly title: string;
  readonly body: string;
}

export interface PullRequestDraft extends BranchPush, PullRequestDescription {}

export type PullRequestState = "open" | "closed" | "merged";

export interface PullRequest extends PullRequestReference {
  readonly branch: string;
  readonly headSha: string;
  readonly body: string;
  readonly state: PullRequestState;
  readonly fromFork: boolean;
}

export type CheckState = "passed" | "failed" | "pending";

export interface CheckSummary {
  readonly state: CheckState;
  readonly summary: string;
}

export type OwnerDecision =
  | { readonly kind: "approve"; readonly headSha: string }
  | { readonly kind: "reimplement"; readonly note: string }
  | { readonly kind: "reject"; readonly reason?: string };

export type UpdateFromMainOutcome = "updated" | "conflicts";

export interface PullRequestClosing {
  readonly deleteBranch: boolean;
}

export interface CodeHost {
  openPullRequest(draft: PullRequestDraft): Promise<PullRequestReference>;
  readPullRequest(pullRequestNumber: number): Promise<PullRequest>;
  listOpenFactoryPullRequests(): Promise<PullRequest[]>;
  listPullRequestsOn(branch: string): Promise<PullRequest[]>;
  pushPullRequestBranch(branchPush: BranchPush): Promise<void>;
  updatePullRequestFromMain(pullRequest: PullRequest): Promise<UpdateFromMainOutcome>;
  updatePullRequest(pullRequestNumber: number, description: PullRequestDescription): Promise<void>;
  closePullRequest(pullRequestNumber: number, closing?: PullRequestClosing): Promise<void>;
  mergePullRequest(pullRequestNumber: number, headSha: string): Promise<void>;
  commentOnPullRequest(pullRequestNumber: number, body: string): Promise<void>;
  readChecks(headSha: string, ciWorkflow: string): Promise<CheckSummary>;
  readOwnerDecision(pullRequestNumber: number, owners: readonly string[]): Promise<OwnerDecision | undefined>;
}
