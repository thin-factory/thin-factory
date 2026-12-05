import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export interface LinearGuardClientOptions {
  readonly apiKey: string;
  readonly fetchImplementation: typeof fetch;
  readonly thinFactoryDirectory: string;
}

export class LinearGuardClient {
  static readonly ENDPOINT = "https://api.linear.app/graphql";

  private static readonly GUARD_QUERY_DIRECTORY = "providers/tracker/linear/guard-queries";

  private static readonly ERRORS_SCHEMA = z.object({ errors: z.array(z.object({ message: z.string() })).min(1) });

  private readonly options: LinearGuardClientOptions;

  constructor(options: LinearGuardClientOptions) {
    this.options = options;
  }

  async query<TData>(queryFileName: string, variables: Record<string, unknown>, dataSchema: z.ZodType<TData>): Promise<TData> {
    const query = await readFile(path.join(this.options.thinFactoryDirectory, LinearGuardClient.GUARD_QUERY_DIRECTORY, queryFileName), "utf8");
    const response = await this.options.fetchImplementation(LinearGuardClient.ENDPOINT, {
      method: "POST",
      headers: { Authorization: this.options.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) throw new Error(`Linear answered ${queryFileName} with ${String(response.status)}`);
    const responseBody: unknown = await response.json();
    const errors = LinearGuardClient.ERRORS_SCHEMA.safeParse(responseBody);
    if (errors.success) throw new Error(`Linear answered ${queryFileName} with errors: ${errors.data.errors.map((error) => error.message).join("; ")}`);
    return z.object({ data: dataSchema }).parse(responseBody).data;
  }
}
