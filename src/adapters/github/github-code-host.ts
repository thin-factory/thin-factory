import { mkdtemp, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import path from "node:path";
import type { Octokit } from "@octokit/rest";
import type { CodeHost, PullRequest, PullRequestDraft, PullRequestReference, PullRequestState } from "../../ports/code-host.ts";
import type { ProcessRunner } from "../../process/process-runner.ts";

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

interface RepositoryName {
  readonly full_name: string;
}

export class GitHubCodeHost implements CodeHost {
  private static readonly TOKEN_USER = "x-access-token";

  private static readonly OPEN_STATE = "open";

  private static readonly SUCCESS_EXIT_CODE = 0;

  private static readonly TRANSFER_DIRECTORY_PREFIX = "factory-push-";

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
    await this.push(draft);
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

  async readPullRequest(pullRequestNumber: number): Promise<PullRequest> {
    const { data } = await this.octokit.rest.pulls.get({ ...this.coordinates, pull_number: pullRequestNumber });
    return {
      number: data.number,
      url: data.html_url,
      branch: data.head.ref,
      headSha: data.head.sha,
      body: data.body ?? "",
      state: GitHubCodeHost.pullRequestStateOf(data.state, data.merged),
      fromFork: GitHubCodeHost.isFork(data.head.repo, data.base.repo),
    };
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

  private async push(draft: PullRequestDraft): Promise<void> {
    const branchReference = `refs/heads/${draft.branch}`;
    const transferDirectory = await mkdtemp(path.join(tmpdir(), GitHubCodeHost.TRANSFER_DIRECTORY_PREFIX));
    try {
      await this.git(draft.branch, transferDirectory, ["init", "--bare", "--quiet"]);
      await this.git(draft.branch, transferDirectory, ["fetch", "--quiet", "--no-tags", draft.branchSource, `${branchReference}:${branchReference}`]);
      await this.git(draft.branch, transferDirectory, [
        "-c",
        `core.hooksPath=${devNull}`,
        "push",
        "--no-verify",
        this.pushUrl,
        `${branchReference}:${branchReference}`,
      ]);
    } finally {
      await rm(transferDirectory, { recursive: true, force: true });
    }
  }

  private async git(branch: string, transferDirectory: string, args: readonly string[]): Promise<void> {
    const outcome = await this.processRunner.run({
      command: "git",
      args,
      workingDirectory: transferDirectory,
      environment: this.pushEnvironment,
    });
    if (outcome.exitCode !== GitHubCodeHost.SUCCESS_EXIT_CODE) {
      throw new Error(`Pushing ${branch} failed:\n${outcome.stderr}`);
    }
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
