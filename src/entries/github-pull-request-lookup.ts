import { z } from "zod";

export interface PullRequestHead {
  readonly branch: string;
  readonly repository: string | null;
}

export interface PullRequestLookup {
  find(pullRequestNumber: number): Promise<PullRequestHead>;
}

export interface GithubPullRequestLookupOptions {
  readonly repository: string;
  readonly token: string;
  readonly fetchImplementation: typeof fetch;
}

export class GithubPullRequestLookup implements PullRequestLookup {
  private static readonly API_URL = "https://api.github.com";

  private static readonly API_VERSION = "2022-11-28";

  private static readonly PULL_REQUEST_RESPONSE_SCHEMA = z.object({ head: z.object({ ref: z.string(), repo: z.object({ full_name: z.string() }).nullable() }) });

  private readonly options: GithubPullRequestLookupOptions;

  constructor(options: GithubPullRequestLookupOptions) {
    this.options = options;
  }

  async find(pullRequestNumber: number): Promise<PullRequestHead> {
    const pullRequestPath = `/repos/${this.options.repository}/pulls/${String(pullRequestNumber)}`;
    const response = await this.options.fetchImplementation(`${GithubPullRequestLookup.API_URL}${pullRequestPath}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.options.token}`,
        "X-GitHub-Api-Version": GithubPullRequestLookup.API_VERSION,
      },
    });
    if (!response.ok) throw new Error(`GitHub answered GET ${pullRequestPath} with ${String(response.status)}`);
    const pullRequest = GithubPullRequestLookup.PULL_REQUEST_RESPONSE_SCHEMA.parse(await response.json());
    return { branch: pullRequest.head.ref, repository: pullRequest.head.repo?.full_name ?? null };
  }
}
