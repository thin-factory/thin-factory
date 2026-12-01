import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { LinearGraphQLClient } from "../../../src/adapters/linear/linear-graphql-client.ts";

const API_KEY = "lin_api_test";
const QUERY = "query Viewer { viewer { name } }";
const VIEWER_SCHEMA = z.object({ viewer: z.object({ name: z.string() }) });

interface RecordedRequest {
  readonly url: string;
  readonly method: string | undefined;
  readonly headers: HeadersInit | undefined;
  readonly body: unknown;
}

function respondingFetch(responseBody: unknown, recordedRequests: RecordedRequest[]): typeof fetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    recordedRequests.push({ url, method: init?.method, headers: init?.headers, body });
    return Promise.resolve(new Response(JSON.stringify(responseBody)));
  };
}

describe("LinearGraphQLClient.request", () => {
  it("posts the query and variables with the API key and returns the parsed data", async () => {
    const recordedRequests: RecordedRequest[] = [];
    const client = new LinearGraphQLClient(API_KEY, respondingFetch({ data: { viewer: { name: "Mo" } } }, recordedRequests));

    const data = await client.request(QUERY, { first: 1 }, VIEWER_SCHEMA);

    assert.deepEqual(data, { viewer: { name: "Mo" } });
    const recordedRequest = recordedRequests[0];
    assert.ok(recordedRequest);
    assert.equal(recordedRequest.url, LinearGraphQLClient.ENDPOINT);
    assert.equal(recordedRequest.method, "POST");
    assert.deepEqual(recordedRequest.headers, { Authorization: API_KEY, "Content-Type": "application/json" });
    assert.deepEqual(recordedRequest.body, { query: QUERY, variables: { first: 1 } });
  });

  it("rejects with the GraphQL error messages", async () => {
    const errorResponse = { errors: [{ message: "Authentication required" }, { message: "Rate limited" }] };
    const client = new LinearGraphQLClient(API_KEY, respondingFetch(errorResponse, []));

    await assert.rejects(client.request(QUERY, {}, VIEWER_SCHEMA), /Authentication required.*Rate limited/s);
  });
});
