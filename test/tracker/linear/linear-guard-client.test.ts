import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { z } from "zod";
import { LinearGuardClient } from "../../../src/tracker/linear/linear-guard-client.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const VIEWER_QUERY = "query Viewer { viewer { id } }\n";

const VIEWER_SCHEMA = z.object({ viewer: z.object({ id: z.string() }) });

class ThinFactoryWithGuardQuery {
  static async create(): Promise<string> {
    const thinFactoryDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-core-"));
    const guardQueryDirectory = path.join(thinFactoryDirectory, "providers/tracker/linear/guard-queries");
    await mkdir(guardQueryDirectory, { recursive: true });
    await writeFile(path.join(guardQueryDirectory, "viewer.graphql"), VIEWER_QUERY);
    return thinFactoryDirectory;
  }
}

describe("LinearGuardClient.query", () => {
  it("sends a guard query file with its variables to Linear with the API key and returns the data", async () => {
    const linearApi = GraphqlApiStub.answering({ data: { viewer: { id: "user-1" } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: await ThinFactoryWithGuardQuery.create() });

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

describe("LinearGuardClient.query failures", () => {
  it("fails naming the status when Linear refuses the request", async () => {
    const linearApi = GraphqlApiStub.answeringWithStatus(401);
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: await ThinFactoryWithGuardQuery.create() });

    await assert.rejects(client.query("viewer.graphql", {}, VIEWER_SCHEMA), /viewer\.graphql.*401/);
  });

  it("fails naming Linear's errors when the query has errors", async () => {
    const linearApi = GraphqlApiStub.answering({ data: null, errors: [{ message: "Entity not found" }] });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: await ThinFactoryWithGuardQuery.create() });

    await assert.rejects(client.query("viewer.graphql", {}, VIEWER_SCHEMA), /viewer\.graphql.*Entity not found/);
  });
});
