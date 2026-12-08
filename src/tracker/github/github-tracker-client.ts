import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export interface GithubTrackerClientOptions {
  readonly token: string;
  readonly fetchImplementation: typeof fetch;
  readonly thinFactoryDirectory: string;
}

export class GithubTrackerClient {
  static readonly ENDPOINT = "https://api.github.com/graphql";

  private static readonly GUARD_QUERY_DIRECTORY = "providers/tracker/github/guard-queries";

  private static readonly NOT_FOUND_ERROR_TYPE = "NOT_FOUND";

  private static readonly ERRORS_SCHEMA = z.object({ errors: z.array(z.object({ type: z.string().optional(), message: z.string() })).min(1) });

  private readonly options: GithubTrackerClientOptions;

  constructor(options: GithubTrackerClientOptions) {
    this.options = options;
  }

  async query<TData>(queryFileName: string, variables: Record<string, unknown>, dataSchema: z.ZodType<TData>): Promise<TData> {
    const query = await readFile(path.join(this.options.thinFactoryDirectory, GithubTrackerClient.GUARD_QUERY_DIRECTORY, queryFileName), "utf8");
    const response = await this.options.fetchImplementation(GithubTrackerClient.ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.options.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) throw new Error(`GitHub answered ${queryFileName} with ${String(response.status)}`);
    const responseBody: unknown = await response.json();
    const errors = GithubTrackerClient.ERRORS_SCHEMA.safeParse(responseBody);
    const failures = errors.success ? errors.data.errors.filter((error) => error.type !== GithubTrackerClient.NOT_FOUND_ERROR_TYPE) : [];
    if (failures.length > 0) throw new Error(`GitHub answered ${queryFileName} with errors: ${failures.map((error) => error.message).join("; ")}`);
    return z.object({ data: dataSchema }).parse(responseBody).data;
  }
}
