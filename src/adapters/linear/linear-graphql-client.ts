import { z } from "zod";

export class LinearGraphQLClient {
  static readonly ENDPOINT = "https://api.linear.app/graphql";

  private static readonly RESPONSE_SCHEMA = z.object({
    data: z.unknown().optional(),
    errors: z.array(z.object({ message: z.string() })).optional(),
  });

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
    if (responseBody.errors !== undefined) {
      const messages = responseBody.errors.map((error) => error.message).join("\n");
      throw new Error(`Linear rejected the request:\n${messages}`);
    }
    return dataSchema.parse(responseBody.data);
  }
}
