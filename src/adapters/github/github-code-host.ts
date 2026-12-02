import { mkdtemp, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import path from "node:path";
import type { Octokit } from "@octokit/rest";
import { z } from "zod";
import { FactoryBranch } from "../../domain/factory-branch.ts";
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
  PullRequestState,
  UpdateFromMainOutcome,
} from "../../ports/code-host.ts";
import type { ProcessOutcome, ProcessRunner } from "../../process/process-runner.ts";

export interface GitHubCodeHostOptions {
  readonly octokit: Octokit;
  readonly repository: string;
  readonly pushUrl: string;
  readonly token: string;
  readonly processRunner: ProcessRunner;
}

interface RepositoryCoordinates {
  readonly owner: string;
  readonly repo: string;
}

interface WorkflowRun {
  readonly status: string | null;
  readonly conclusion: string | null;
  readonly html_url: string;
}

interface PushOptions {
  readonly force: boolean;
}

interface RepositoryName {
  readonly full_name: string;
}

interface Review {
  readonly user: { readonly login: string } | null;
  readonly state: string;
  readonly commit_id: string | null;
  readonly submitted_at?: string;
}

interface ConversationComment {
  readonly user: { readonly login: string } | null;
  readonly body?: string;
  readonly created_at: string;
}

interface OwnerCommand {
  readonly requestedAt: number;
  readonly decision: OwnerDecision;
}

interface PullRequestData {
  readonly number: number;
  readonly html_url: string;
  readonly state: string;
  readonly body: string | null;
  readonly head: { readonly ref: string; readonly sha: string; readonly repo: RepositoryName | null };
  readonly base: { readonly repo: RepositoryName };
}

export class GitHubCodeHost implements CodeHost {
  private static readonly TOKEN_USER = "x-access-token";

  private static readonly OPEN_STATE = "open";

  private static readonly CLOSED_STATE = "closed";

  private static readonly ALL_STATES = "all";

  private static readonly COMPLETED_STATUS = "completed";

  private static readonly ACTIVE_WORKFLOW_STATE = "active";

  private static readonly PASSING_CONCLUSIONS: readonly string[] = ["success", "neutral", "skipped"];

  private static readonly PAGE_SIZE = 100;

  private static readonly APPROVED_REVIEW_STATE = "APPROVED";

  private static readonly DECISIVE_REVIEW_STATES: readonly string[] = [GitHubCodeHost.APPROVED_REVIEW_STATE, "CHANGES_REQUESTED"];

  private static readonly REIMPLEMENT_COMMAND = /^\/reimplement(?:\s+(?<note>[\s\S]*))?$/;

  private static readonly REJECT_COMMAND = /^\/reject(?:\s+(?<reason>[\s\S]*))?$/;

  private static readonly SUCCESS_EXIT_CODE = 0;

  private static readonly MISSING_REFERENCE_STATUS = 422;

  private static readonly MISSING_REFERENCE_MESSAGE = "Reference does not exist";

  private static readonly MISSING_REFERENCE_ERROR = z.object({
    status: z.literal(GitHubCodeHost.MISSING_REFERENCE_STATUS),
    response: z.object({ data: z.object({ message: z.literal(GitHubCodeHost.MISSING_REFERENCE_MESSAGE) }) }),
  });

  private static readonly TRANSFER_DIRECTORY_PREFIX = "factory-push-";

  private static readonly FORCE_REFSPEC_PREFIX = "+";

  private static readonly HOOKLESS_CONFIG: readonly string[] = ["-c", `core.hooksPath=${devNull}`];

  private static readonly COMMITTER_CONFIG: readonly string[] = ["-c", "user.name=Factory", "-c", "user.email=factory@users.noreply.github.com"];

  private readonly octokit: Octokit;
  private readonly coordinates: RepositoryCoordinates;
  private readonly pushUrl: string;
  private readonly pushEnvironment: NodeJS.ProcessEnv;
  private readonly processRunner: ProcessRunner;

  constructor(options: GitHubCodeHostOptions) {
    this.octokit = options.octokit;
    this.coordinates = GitHubCodeHost.coordinatesOf(options.repository);
    this.pushUrl = options.pushUrl;
    this.pushEnvironment = GitHubCodeHost.pushEnvironmentFor(options.token);
    this.processRunner = options.processRunner;
  }

  async openPullRequest(draft: PullRequestDraft): Promise<PullRequestReference> {
    await this.push(draft, { force: true });
    const repository = await this.octokit.rest.repos.get({ ...this.coordinates });
    const pullRequest = await this.octokit.rest.pulls.create({
      ...this.coordinates,
      head: draft.branch,
      base: repository.data.default_branch,
      title: draft.title,
      body: draft.body,
    });
    return { number: pullRequest.data.number, url: pullRequest.data.html_url };
  }

  async pushPullRequestBranch(branchPush: BranchPush): Promise<void> {
    await this.push(branchPush, { force: false });
  }

  async updatePullRequestFromMain(pullRequest: PullRequest): Promise<UpdateFromMainOutcome> {
    const repository = await this.octokit.rest.repos.get({ ...this.coordinates });
    const defaultBranch = repository.data.default_branch;
    const defaultBranchReference = `refs/remotes/origin/${defaultBranch}`;
    const branchReference = `refs/heads/${pullRequest.branch}`;
    const updating = `Updating ${pullRequest.branch}`;
    return this.inTransferDirectory<UpdateFromMainOutcome>(async (transferDirectory) => {
      await this.git(transferDirectory, ["init", "--quiet"], updating);
      const fetchRefspecs = [`refs/heads/${defaultBranch}:${defaultBranchReference}`, `${branchReference}:${branchReference}`];
      await this.git(transferDirectory, ["fetch", "--quiet", "--no-tags", this.pushUrl, ...fetchRefspecs], updating);
      await this.git(transferDirectory, [...GitHubCodeHost.HOOKLESS_CONFIG, "checkout", "--quiet", "-B", pullRequest.branch, pullRequest.headSha], updating);
      const mergeMessage = `Merge ${defaultBranch} into ${pullRequest.branch}`;
      const merge = await this.runGit(transferDirectory, [...GitHubCodeHost.HOOKLESS_CONFIG, ...GitHubCodeHost.COMMITTER_CONFIG, "merge", "--quiet", "--no-edit", "-m", mergeMessage, defaultBranchReference]);
      if (merge.exitCode !== GitHubCodeHost.SUCCESS_EXIT_CODE) return this.abortConflictingMerge(transferDirectory, merge, updating);
      await this.git(transferDirectory, [...GitHubCodeHost.HOOKLESS_CONFIG, "push", "--no-verify", this.pushUrl, `${branchReference}:${branchReference}`], updating);
      return "updated";
    });
  }

  private async abortConflictingMerge(transferDirectory: string, merge: ProcessOutcome, updating: string): Promise<UpdateFromMainOutcome> {
    const abort = await this.runGit(transferDirectory, [...GitHubCodeHost.HOOKLESS_CONFIG, "merge", "--abort"]);
    if (abort.exitCode !== GitHubCodeHost.SUCCESS_EXIT_CODE) throw new Error(`${updating} failed:\n${merge.stderr}`);
    return "conflicts";
  }

  async updatePullRequest(pullRequestNumber: number, description: PullRequestDescription): Promise<void> {
    await this.octokit.rest.pulls.update({ ...this.coordinates, pull_number: pullRequestNumber, title: description.title, body: description.body });
  }

  async closePullRequest(pullRequestNumber: number, closing?: PullRequestClosing): Promise<void> {
    const { data } = await this.octokit.rest.pulls.update({ ...this.coordinates, pull_number: pullRequestNumber, state: GitHubCodeHost.CLOSED_STATE });
    if (closing?.deleteBranch !== true) return;
    await this.deleteBranch(data.head.ref);
  }

  private async deleteBranch(branch: string): Promise<void> {
    try {
      await this.octokit.rest.git.deleteRef({ ...this.coordinates, ref: `heads/${branch}` });
    } catch (error) {
      if (GitHubCodeHost.isMissingReference(error)) return;
      throw error;
    }
  }

  private static isMissingReference(error: unknown): boolean {
    return GitHubCodeHost.MISSING_REFERENCE_ERROR.safeParse(error).success;
  }

  async mergePullRequest(pullRequestNumber: number, headSha: string): Promise<void> {
    await this.octokit.rest.pulls.merge({ ...this.coordinates, pull_number: pullRequestNumber, sha: headSha });
  }

  async commentOnPullRequest(pullRequestNumber: number, body: string): Promise<void> {
    await this.octokit.rest.issues.createComment({ ...this.coordinates, issue_number: pullRequestNumber, body });
  }

  async readPullRequest(pullRequestNumber: number): Promise<PullRequest> {
    const { data } = await this.octokit.rest.pulls.get({ ...this.coordinates, pull_number: pullRequestNumber });
    return GitHubCodeHost.pullRequestOf(data, data.merged);
  }

  async listOpenFactoryPullRequests(): Promise<PullRequest[]> {
    const listedPullRequests = await this.octokit.paginate(this.octokit.rest.pulls.list, {
      ...this.coordinates,
      state: GitHubCodeHost.OPEN_STATE,
      per_page: GitHubCodeHost.PAGE_SIZE,
    });
    return listedPullRequests
      .map((listedPullRequest) => GitHubCodeHost.pullRequestOf(listedPullRequest, listedPullRequest.merged_at !== null))
      .filter((pullRequest) => !pullRequest.fromFork && FactoryBranch.issueIdentifier(pullRequest.branch) !== undefined);
  }

  async listPullRequestsOn(branch: string): Promise<PullRequest[]> {
    const listedPullRequests = await this.octokit.paginate(this.octokit.rest.pulls.list, {
      ...this.coordinates,
      head: `${this.coordinates.owner}:${branch}`,
      state: GitHubCodeHost.ALL_STATES,
      per_page: GitHubCodeHost.PAGE_SIZE,
    });
    return listedPullRequests
      .map((listedPullRequest) => GitHubCodeHost.pullRequestOf(listedPullRequest, listedPullRequest.merged_at !== null))
      .filter((pullRequest) => !pullRequest.fromFork && pullRequest.branch === branch);
  }

  private static pullRequestOf(data: PullRequestData, merged: boolean): PullRequest {
    return {
      number: data.number,
      url: data.html_url,
      branch: data.head.ref,
      headSha: data.head.sha,
      body: data.body ?? "",
      state: GitHubCodeHost.pullRequestStateOf(data.state, merged),
      fromFork: GitHubCodeHost.isFork(data.head.repo, data.base.repo),
    };
  }

  async readChecks(headSha: string, ciWorkflow: string): Promise<CheckSummary> {
    const workflowId = await this.activeWorkflowId(ciWorkflow);
    const { data } = await this.octokit.rest.actions.listWorkflowRuns({
      ...this.coordinates,
      workflow_id: workflowId,
      head_sha: headSha,
      per_page: GitHubCodeHost.PAGE_SIZE,
    });
    return GitHubCodeHost.checkSummaryOf(data.workflow_runs, headSha, ciWorkflow);
  }

  async readOwnerDecision(pullRequestNumber: number, owners: readonly string[]): Promise<OwnerDecision | undefined> {
    const { headSha, state } = await this.readPullRequest(pullRequestNumber);
    const latestOwnerVerdict = await this.latestOwnerVerdict(pullRequestNumber, headSha, owners);
    const latestOwnerCommand = await this.latestOwnerCommand(pullRequestNumber, owners);
    const verdictTime = GitHubCodeHost.timeOf(latestOwnerVerdict?.submitted_at);
    const isCommandLatest = latestOwnerCommand !== undefined && latestOwnerCommand.requestedAt > verdictTime;
    if (isCommandLatest) return latestOwnerCommand.decision;
    if (state === "closed") return this.ownerCloseOf(pullRequestNumber, owners);
    if (latestOwnerVerdict?.state !== GitHubCodeHost.APPROVED_REVIEW_STATE) return undefined;
    return { kind: "approve", headSha };
  }

  private async ownerCloseOf(pullRequestNumber: number, owners: readonly string[]): Promise<OwnerDecision | undefined> {
    const { data } = await this.octokit.rest.issues.get({ ...this.coordinates, issue_number: pullRequestNumber });
    if (!GitHubCodeHost.isOwner(data.closed_by?.login, owners)) return undefined;
    return { kind: "reject" };
  }

  private async latestOwnerVerdict(pullRequestNumber: number, headSha: string, owners: readonly string[]): Promise<Review | undefined> {
    const reviews = await this.octokit.paginate(this.octokit.rest.pulls.listReviews, {
      ...this.coordinates,
      pull_number: pullRequestNumber,
      per_page: GitHubCodeHost.PAGE_SIZE,
    });
    return reviews.filter((review) => GitHubCodeHost.isOwnerVerdictOn(review, headSha, owners)).at(-1);
  }

  private async latestOwnerCommand(pullRequestNumber: number, owners: readonly string[]): Promise<OwnerCommand | undefined> {
    const comments = await this.octokit.paginate(this.octokit.rest.issues.listComments, {
      ...this.coordinates,
      issue_number: pullRequestNumber,
      per_page: GitHubCodeHost.PAGE_SIZE,
    });
    return comments.flatMap((comment) => GitHubCodeHost.ownerCommandOf(comment, owners)).at(-1);
  }

  private static ownerCommandOf(comment: ConversationComment, owners: readonly string[]): OwnerCommand[] {
    const isByOwner = GitHubCodeHost.isOwner(comment.user?.login, owners);
    const decision = GitHubCodeHost.commandDecisionOf(comment.body ?? "");
    if (!isByOwner || decision === undefined) return [];
    return [{ requestedAt: Date.parse(comment.created_at), decision }];
  }

  private static commandDecisionOf(body: string): OwnerDecision | undefined {
    const reimplement = GitHubCodeHost.REIMPLEMENT_COMMAND.exec(body);
    if (reimplement !== null) return { kind: "reimplement", note: (reimplement.groups?.note ?? "").trim() };
    const reject = GitHubCodeHost.REJECT_COMMAND.exec(body);
    if (reject === null) return undefined;
    const reason = (reject.groups?.reason ?? "").trim();
    if (reason === "") return { kind: "reject" };
    return { kind: "reject", reason };
  }

  private static timeOf(timestamp: string | undefined): number {
    if (timestamp === undefined) return Number.NEGATIVE_INFINITY;
    return Date.parse(timestamp);
  }

  private static isOwner(login: string | undefined, owners: readonly string[]): boolean {
    if (login === undefined) return false;
    const caseFreeLogin = login.toLowerCase();
    return owners.some((owner) => owner.toLowerCase() === caseFreeLogin);
  }

  private static isOwnerVerdictOn(review: Review, headSha: string, owners: readonly string[]): boolean {
    const isByOwner = GitHubCodeHost.isOwner(review.user?.login, owners);
    const isOnHead = review.commit_id === headSha;
    const isVerdict = GitHubCodeHost.DECISIVE_REVIEW_STATES.includes(review.state);
    return isByOwner && isOnHead && isVerdict;
  }

  private async activeWorkflowId(ciWorkflow: string): Promise<number> {
    const workflows = await this.octokit.paginate(this.octokit.rest.actions.listRepoWorkflows, {
      ...this.coordinates,
      per_page: GitHubCodeHost.PAGE_SIZE,
    });
    const activeWorkflows = workflows.filter((candidate) => candidate.name === ciWorkflow && candidate.state === GitHubCodeHost.ACTIVE_WORKFLOW_STATE);
    const [workflow, ...otherWorkflows] = activeWorkflows;
    if (workflow === undefined) throw new Error(`The repository has no active workflow named ${ciWorkflow}.`);
    if (otherWorkflows.length > 0) {
      const paths = activeWorkflows.map((activeWorkflow) => activeWorkflow.path).join(", ");
      throw new Error(`The repository has several active workflows named ${ciWorkflow}: ${paths}. Give the CI workflow a unique name.`);
    }
    return workflow.id;
  }

  private static checkSummaryOf(runs: readonly WorkflowRun[], headSha: string, ciWorkflow: string): CheckSummary {
    if (runs.length === 0) return { state: "pending", summary: `The CI workflow ${ciWorkflow} has not run on ${headSha} yet.` };
    const failedRuns = runs.filter((run) => GitHubCodeHost.isCompleted(run) && !GitHubCodeHost.isPassing(run));
    if (failedRuns.length > 0) {
      const failures = failedRuns.map((run) => `- ${run.conclusion ?? "no conclusion"}: ${run.html_url}`).join("\n");
      return { state: "failed", summary: `The CI workflow ${ciWorkflow} failed on ${headSha}:\n${failures}` };
    }
    const runningRun = runs.find((run) => !GitHubCodeHost.isCompleted(run));
    if (runningRun !== undefined) {
      return { state: "pending", summary: `The CI workflow ${ciWorkflow} is still running on ${headSha}: ${runningRun.html_url}` };
    }
    return { state: "passed", summary: `The CI workflow ${ciWorkflow} passed on ${headSha}.` };
  }

  private static isCompleted(run: WorkflowRun): boolean {
    return run.status === GitHubCodeHost.COMPLETED_STATUS;
  }

  private static isPassing(run: WorkflowRun): boolean {
    return run.conclusion !== null && GitHubCodeHost.PASSING_CONCLUSIONS.includes(run.conclusion);
  }

  private static isFork(headRepository: RepositoryName | null, baseRepository: RepositoryName): boolean {
    if (headRepository === null) return true;
    return headRepository.full_name !== baseRepository.full_name;
  }

  private static pullRequestStateOf(state: string, merged: boolean): PullRequestState {
    if (merged) return "merged";
    if (state === GitHubCodeHost.OPEN_STATE) return "open";
    return "closed";
  }

  private async push(branchPush: BranchPush, options: PushOptions): Promise<void> {
    const branchReference = `refs/heads/${branchPush.branch}`;
    const pushRefspec = `${options.force ? GitHubCodeHost.FORCE_REFSPEC_PREFIX : ""}${branchReference}:${branchReference}`;
    const pushing = `Pushing ${branchPush.branch}`;
    await this.inTransferDirectory(async (transferDirectory) => {
      await this.git(transferDirectory, ["init", "--bare", "--quiet"], pushing);
      await this.git(transferDirectory, ["fetch", "--quiet", "--no-tags", branchPush.branchSource, `${branchReference}:${branchReference}`], pushing);
      await this.git(transferDirectory, ["-c", `core.hooksPath=${devNull}`, "push", "--no-verify", this.pushUrl, pushRefspec], pushing);
    });
  }

  private async inTransferDirectory<Result>(work: (transferDirectory: string) => Promise<Result>): Promise<Result> {
    const transferDirectory = await mkdtemp(path.join(tmpdir(), GitHubCodeHost.TRANSFER_DIRECTORY_PREFIX));
    try {
      return await work(transferDirectory);
    } finally {
      await rm(transferDirectory, { recursive: true, force: true });
    }
  }

  private async git(transferDirectory: string, args: readonly string[], gitAction: string): Promise<void> {
    const outcome = await this.runGit(transferDirectory, args);
    if (outcome.exitCode !== GitHubCodeHost.SUCCESS_EXIT_CODE) {
      throw new Error(`${gitAction} failed:\n${outcome.stderr}`);
    }
  }

  private async runGit(transferDirectory: string, args: readonly string[]): Promise<ProcessOutcome> {
    return this.processRunner.run({
      command: "git",
      args,
      workingDirectory: transferDirectory,
      environment: this.pushEnvironment,
    });
  }

  private static pushEnvironmentFor(token: string): NodeJS.ProcessEnv {
    const basicCredentials = Buffer.from(`${GitHubCodeHost.TOKEN_USER}:${token}`).toString("base64");
    return {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: devNull,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basicCredentials}`,
    };
  }

  private static coordinatesOf(repository: string): RepositoryCoordinates {
    const [owner, repo] = repository.split("/");
    if (owner === undefined || repo === undefined) throw new Error(`The repository ${repository} is not owner/name`);
    return { owner, repo };
  }
}
