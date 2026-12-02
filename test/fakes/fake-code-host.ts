import { FactoryBranch } from "../../src/domain/factory-branch.ts";
import type {
  BranchPush,
  CheckSummary,
  CodeHost,
  OwnerDecision,
  PullRequest,
  PullRequestClosing,
  PullRequestDescription,
  PullRequestDraft,
  PullRequestReference,
  UpdateFromMainOutcome,
} from "../../src/ports/code-host.ts";

export interface CheckRead {
  readonly headSha: string;
  readonly ciWorkflow: string;
}

export interface PullRequestUpdate extends PullRequestDescription {
  readonly pullRequestNumber: number;
}

interface OwnerDecisionEvent {
  readonly pullRequestNumber: number;
  readonly login: string;
  readonly decision: OwnerDecision;
}

export interface PullRequestComment {
  readonly pullRequestNumber: number;
  readonly body: string;
}

export class FakeCodeHost implements CodeHost {
  readonly openedPullRequests: PullRequestDraft[] = [];
  readonly checkReads: CheckRead[] = [];
  readonly pushedBranches: BranchPush[] = [];
  readonly pullRequestsUpdatedFromMain: number[] = [];
  readonly updatedPullRequests: PullRequestUpdate[] = [];
  readonly closedPullRequests: number[] = [];
  readonly deletedBranches: string[] = [];
  readonly mergedPullRequests: number[] = [];
  readonly pullRequestComments: PullRequestComment[] = [];
  tokenLogin = "factory-app";
  private readonly pullRequests = new Map<number, PullRequest>();
  private readonly checks = new Map<string, CheckSummary>();
  private readonly decisionEvents: OwnerDecisionEvent[] = [];
  private readonly closers = new Map<number, string>();
  private readonly branchesConflictingWithMain = new Set<string>();
  private readonly updateFromMainFailures = new Map<string, string>();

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

  listPullRequestsOn(branch: string): Promise<PullRequest[]> {
    return Promise.resolve([...this.pullRequests.values()].filter((pullRequest) => pullRequest.branch === branch && !pullRequest.fromFork));
  }

  pushPullRequestBranch(branchPush: BranchPush): Promise<void> {
    this.pushedBranches.push(branchPush);
    this.branchesConflictingWithMain.delete(branchPush.branch);
    const pullRequest = [...this.pullRequests.values()].find((candidate) => candidate.branch === branchPush.branch && candidate.state === "open");
    if (pullRequest === undefined) return Promise.reject(new Error(`FakeCodeHost has no open PR on ${branchPush.branch}`));
    const headSha = `head-of-${branchPush.branch}-push-${String(this.pushedBranches.length)}`;
    this.pullRequests.set(pullRequest.number, { ...pullRequest, headSha });
    return Promise.resolve();
  }

  conflictWithMain(branch: string): void {
    this.branchesConflictingWithMain.add(branch);
  }

  failUpdateFromMain(branch: string, reason: string): void {
    this.updateFromMainFailures.set(branch, reason);
  }

  async updatePullRequestFromMain(pullRequest: PullRequest): Promise<UpdateFromMainOutcome> {
    const failure = this.updateFromMainFailures.get(pullRequest.branch);
    if (failure !== undefined) throw new Error(failure);
    const current = await this.readPullRequest(pullRequest.number);
    if (current.state !== "open") throw new Error(`FakeCodeHost PR #${String(pullRequest.number)} is not open`);
    if (current.headSha !== pullRequest.headSha) throw new Error(`FakeCodeHost PR #${String(pullRequest.number)} is at ${current.headSha}, not ${pullRequest.headSha}`);
    if (this.branchesConflictingWithMain.has(current.branch)) return "conflicts";
    this.pullRequestsUpdatedFromMain.push(pullRequest.number);
    const headSha = `head-of-${current.branch}-update-${String(this.pullRequestsUpdatedFromMain.length)}`;
    this.pullRequests.set(pullRequest.number, { ...current, headSha });
    return "updated";
  }

  updatePullRequest(pullRequestNumber: number, description: PullRequestDescription): Promise<void> {
    const pullRequest = this.pullRequests.get(pullRequestNumber);
    if (pullRequest === undefined) return Promise.reject(new Error(`FakeCodeHost has no PR #${String(pullRequestNumber)}`));
    this.pullRequests.set(pullRequestNumber, { ...pullRequest, body: description.body });
    this.updatedPullRequests.push({ pullRequestNumber, ...description });
    return Promise.resolve();
  }

  closePullRequest(pullRequestNumber: number, closing?: PullRequestClosing): Promise<void> {
    const pullRequest = this.pullRequests.get(pullRequestNumber);
    if (pullRequest === undefined) return Promise.reject(new Error(`FakeCodeHost has no PR #${String(pullRequestNumber)}`));
    this.pullRequests.set(pullRequestNumber, { ...pullRequest, state: "closed" });
    this.closedPullRequests.push(pullRequestNumber);
    this.closers.set(pullRequestNumber, this.tokenLogin);
    if (closing?.deleteBranch === true) this.deletedBranches.push(pullRequest.branch);
    return Promise.resolve();
  }

  async mergePullRequest(pullRequestNumber: number, headSha: string): Promise<void> {
    const pullRequest = await this.readPullRequest(pullRequestNumber);
    if (pullRequest.headSha !== headSha) throw new Error(`FakeCodeHost PR #${String(pullRequestNumber)} is at ${pullRequest.headSha}, not ${headSha}`);
    this.pullRequests.set(pullRequestNumber, { ...pullRequest, state: "merged" });
    this.mergedPullRequests.push(pullRequestNumber);
  }

  async commentOnPullRequest(pullRequestNumber: number, body: string): Promise<void> {
    await this.readPullRequest(pullRequestNumber);
    this.pullRequestComments.push({ pullRequestNumber, body });
  }

  readChecks(headSha: string, ciWorkflow: string): Promise<CheckSummary> {
    this.checkReads.push({ headSha, ciWorkflow });
    return Promise.resolve(this.checks.get(headSha) ?? { state: "pending", summary: `The CI workflow ${ciWorkflow} has not run on ${headSha} yet.` });
  }

  async approve(pullRequestNumber: number, login: string): Promise<void> {
    const { headSha } = await this.readPullRequest(pullRequestNumber);
    this.decisionEvents.push({ pullRequestNumber, login, decision: { kind: "approve", headSha } });
  }

  async requestReimplement(pullRequestNumber: number, login: string, note: string): Promise<void> {
    await this.readPullRequest(pullRequestNumber);
    this.decisionEvents.push({ pullRequestNumber, login, decision: { kind: "reimplement", note } });
  }

  async requestReject(pullRequestNumber: number, login: string, reason?: string): Promise<void> {
    await this.readPullRequest(pullRequestNumber);
    const decision: OwnerDecision = reason === undefined ? { kind: "reject" } : { kind: "reject", reason };
    this.decisionEvents.push({ pullRequestNumber, login, decision });
  }

  async closeAs(pullRequestNumber: number, login: string): Promise<void> {
    const pullRequest = await this.readPullRequest(pullRequestNumber);
    this.pullRequests.set(pullRequestNumber, { ...pullRequest, state: "closed" });
    this.closers.set(pullRequestNumber, login);
  }

  async readOwnerDecision(pullRequestNumber: number, owners: readonly string[]): Promise<OwnerDecision | undefined> {
    const { headSha, state } = await this.readPullRequest(pullRequestNumber);
    const isCurrentOwnerDecision = (event: OwnerDecisionEvent) => {
      const isOnPullRequestByOwner = event.pullRequestNumber === pullRequestNumber && owners.includes(event.login);
      const isCurrent = event.decision.kind !== "approve" || event.decision.headSha === headSha;
      return isOnPullRequestByOwner && isCurrent;
    };
    const latestDecision = this.decisionEvents.filter(isCurrentOwnerDecision).at(-1)?.decision;
    const isCommandLatest = latestDecision !== undefined && latestDecision.kind !== "approve";
    if (isCommandLatest) return latestDecision;
    const closer = this.closers.get(pullRequestNumber);
    const isClosedByOwner = state === "closed" && closer !== undefined && owners.includes(closer);
    if (isClosedByOwner) return { kind: "reject" };
    return latestDecision;
  }
}
