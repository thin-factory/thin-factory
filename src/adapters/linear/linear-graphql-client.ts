import { z } from "zod";

export class LinearGraphQLClient {
  static readonly ENDPOINT = "https://api.linear.app/graphql";

  private static readonly RESPONSE_SCHEMA = z.object({ data: z.unknown() });

  private readonly apiKey: string;
  private readonly fetchImplementation: typeof fetch;

  constructor(apiKey: string, fetchImplementation: typeof fetch) {
    this.apiKey = apiKey;
    this.fetchImplementation = fetchImplementation;
  }

  async request<TData>(query: string, variables: Record<string, unknown>, dataSchema: z.ZodType<TData>): Promise<TData> {
    const response = await this.fetchImplementation(LinearGraphQLClient.ENDPOINT, {
      method: "POST",
      headers: { Authorization: this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const responseBody = LinearGraphQLClient.RESPONSE_SCHEMA.parse(await response.json());
    return dataSchema.parse(responseBody.data);
  }
}
