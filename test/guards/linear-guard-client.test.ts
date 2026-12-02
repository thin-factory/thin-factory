import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { z } from "zod";
import { LinearGuardClient } from "../../src/guards/linear-guard-client.ts";
import { LinearApiStub } from "../support/linear-api-stub.ts";

const VIEWER_QUERY = "query Viewer { viewer { id } }\n";

const VIEWER_SCHEMA = z.object({ viewer: z.object({ id: z.string() }) });

class FactoryWithGuardQuery {
  static async create(): Promise<string> {
    const factoryDirectory = await mkdtemp(path.join(tmpdir(), "factory-core-"));
    const guardQueryDirectory = path.join(factoryDirectory, "providers/linear/guard-queries");
    await mkdir(guardQueryDirectory, { recursive: true });
    await writeFile(path.join(guardQueryDirectory, "viewer.graphql"), VIEWER_QUERY);
    return factoryDirectory;
  }
}

describe("LinearGuardClient.query", () => {
  it("sends a guard query file with its variables to Linear with the API key and returns the data", async () => {
    const linearApi = LinearApiStub.answering({ data: { viewer: { id: "user-1" } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, factoryDirectory: await FactoryWithGuardQuery.create() });

    const data = await client.query("viewer.graphql", { team: "KUD" }, VIEWER_SCHEMA);

    assert.deepEqual(data, { viewer: { id: "user-1" } });
    const request = linearApi.requests[0];
    assert.ok(request, "Linear was called");
    assert.equal(request.url, "https://api.linear.app/graphql");
    assert.equal(request.method, "POST");
    assert.equal(request.headers.get("authorization"), "lin_api_key");
    assert.deepEqual(request.body, { query: VIEWER_QUERY, variables: { team: "KUD" } });
  });
});
