import { z } from "zod";

export interface GithubGuardClientOptions {
  readonly repository: string;
  readonly token: string;
  readonly fetchImplementation: typeof fetch;
}

export class GithubGuardClient {
  private static readonly API_URL = "https://api.github.com";

  private static readonly API_VERSION = "2022-11-28";

  private readonly options: GithubGuardClientOptions;

  constructor(options: GithubGuardClientOptions) {
    this.options = options;
  }

  async get<TData>(repositoryPath: string, dataSchema: z.ZodType<TData>): Promise<TData> {
    const requestPath = `/repos/${this.options.repository}${repositoryPath}`;
    const response = await this.options.fetchImplementation(`${GithubGuardClient.API_URL}${requestPath}`, { headers: this.headers() });
    if (!response.ok) throw new Error(`GitHub answered GET ${requestPath} with ${String(response.status)}`);
    return dataSchema.parse(await response.json());
  }

  async post<TData>(repositoryPath: string, body: object, dataSchema: z.ZodType<TData>): Promise<TData> {
    const requestPath = `/repos/${this.options.repository}${repositoryPath}`;
    const response = await this.options.fetchImplementation(`${GithubGuardClient.API_URL}${requestPath}`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GitHub answered POST ${requestPath} with ${String(response.status)}`);
    return dataSchema.parse(await response.json());
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${this.options.token}`,
      "X-GitHub-Api-Version": GithubGuardClient.API_VERSION,
    };
  }
}
