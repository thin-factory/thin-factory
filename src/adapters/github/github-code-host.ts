import type { Octokit } from "@octokit/rest";
import type { CodeHost, PullRequestDraft, PullRequestReference } from "../../ports/code-host.ts";
import type { ProcessRunner } from "../../process/process-runner.ts";

export interface GitHubCodeHostOptions {
  readonly octokit: Octokit;
  readonly repository: string;
  readonly pushUrl: string;
  readonly processRunner: ProcessRunner;
}

interface RepositoryCoordinates {
  readonly owner: string;
  readonly repo: string;
}

export class GitHubCodeHost implements CodeHost {
  private readonly octokit: Octokit;
  private readonly coordinates: RepositoryCoordinates;
  private readonly pushUrl: string;
  private readonly processRunner: ProcessRunner;

  constructor(options: GitHubCodeHostOptions) {
    this.octokit = options.octokit;
    this.coordinates = GitHubCodeHost.coordinatesOf(options.repository);
    this.pushUrl = options.pushUrl;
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

  private async push(draft: PullRequestDraft): Promise<void> {
    await this.processRunner.run({
      command: "git",
      args: ["push", this.pushUrl, `refs/heads/${draft.branch}:refs/heads/${draft.branch}`],
      workingDirectory: draft.workingDirectory,
    });
  }

  private static coordinatesOf(repository: string): RepositoryCoordinates {
    const [owner, repo] = repository.split("/");
    if (owner === undefined || repo === undefined) throw new Error(`The repository ${repository} is not owner/name`);
    return { owner, repo };
  }
}
