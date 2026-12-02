import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export interface LinearGuardClientOptions {
  readonly apiKey: string;
  readonly fetchImplementation: typeof fetch;
  readonly factoryDirectory: string;
}

export class LinearGuardClient {
  static readonly ENDPOINT = "https://api.linear.app/graphql";

  private static readonly GUARD_QUERY_DIRECTORY = "providers/linear/guard-queries";

  private readonly options: LinearGuardClientOptions;

  constructor(options: LinearGuardClientOptions) {
    this.options = options;
  }

  async query<TData>(queryFileName: string, variables: Record<string, unknown>, dataSchema: z.ZodType<TData>): Promise<TData> {
    const query = await readFile(path.join(this.options.factoryDirectory, LinearGuardClient.GUARD_QUERY_DIRECTORY, queryFileName), "utf8");
    const response = await this.options.fetchImplementation(LinearGuardClient.ENDPOINT, {
      method: "POST",
      headers: { Authorization: this.options.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const responseBody = z.object({ data: dataSchema }).parse(await response.json());
    return responseBody.data;
  }
}
