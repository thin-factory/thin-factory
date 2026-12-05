import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { z } from "zod";
import { GithubTrackerClient } from "../../../src/tracker/github/github-tracker-client.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const ISSUE_QUERY = "query Issue($number: Int!) { repository(owner: \"acme\", name: \"app\") { issue(number: $number) { id } } }\n";

const ISSUE_SCHEMA = z.object({ repository: z.object({ issue: z.object({ id: z.string() }).nullable() }) });

class ThinFactoryWithGuardQuery {
  static async create(): Promise<string> {
    const thinFactoryDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-core-"));
    const guardQueryDirectory = path.join(thinFactoryDirectory, "providers/tracker/github/guard-queries");
    await mkdir(guardQueryDirectory, { recursive: true });
    await writeFile(path.join(guardQueryDirectory, "issue.graphql"), ISSUE_QUERY);
    return thinFactoryDirectory;
  }

  static async clientOf(githubApi: GraphqlApiStub): Promise<GithubTrackerClient> {
    return new GithubTrackerClient({ token: "ghs_token", fetchImplementation: githubApi.fetch, thinFactoryDirectory: await ThinFactoryWithGuardQuery.create() });
  }
}

describe("GithubTrackerClient.query", () => {
  it("sends a guard query file with its variables to GitHub GraphQL with the token and returns the data", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { repository: { issue: { id: "I_42" } } } });
    const client = await ThinFactoryWithGuardQuery.clientOf(githubApi);

    const data = await client.query("issue.graphql", { number: 42 }, ISSUE_SCHEMA);

    assert.deepEqual(data, { repository: { issue: { id: "I_42" } } });
    const request = githubApi.requests[0];
    assert.ok(request, "GitHub was called");
    assert.equal(request.url, "https://api.github.com/graphql");
    assert.equal(request.method, "POST");
    assert.equal(request.headers.get("authorization"), "Bearer ghs_token");
    assert.deepEqual(request.body, { query: ISSUE_QUERY, variables: { number: 42 } });
  });

  it("answers a missing node as null when GitHub's only errors are NOT_FOUND", async () => {
    const githubApi = GraphqlApiStub.answering({
      data: { repository: { issue: null } },
      errors: [{ type: "NOT_FOUND", path: ["repository", "issue"], message: "Could not resolve to an Issue with the number of 999." }],
    });
    const client = await ThinFactoryWithGuardQuery.clientOf(githubApi);

    const data = await client.query("issue.graphql", { number: 999 }, ISSUE_SCHEMA);

    assert.deepEqual(data, { repository: { issue: null } });
  });
});

describe("GithubTrackerClient.query failures", () => {
  it("fails naming the status when GitHub refuses the request", async () => {
    const client = await ThinFactoryWithGuardQuery.clientOf(GraphqlApiStub.answeringWithStatus(401));

    await assert.rejects(client.query("issue.graphql", { number: 42 }, ISSUE_SCHEMA), /issue\.graphql.*401/);
  });

  it("fails naming GitHub's errors when one isn't NOT_FOUND", async () => {
    const githubApi = GraphqlApiStub.answering({
      data: null,
      errors: [
        { type: "NOT_FOUND", message: "Could not resolve to an Issue with the number of 999." },
        { type: "FORBIDDEN", message: "Resource not accessible by integration" },
      ],
    });
    const client = await ThinFactoryWithGuardQuery.clientOf(githubApi);

    await assert.rejects(client.query("issue.graphql", { number: 42 }, ISSUE_SCHEMA), /issue\.graphql.*Resource not accessible by integration/);
  });

  it("fails naming GitHub's errors when an error has no type", async () => {
    const githubApi = GraphqlApiStub.answering({ errors: [{ message: "Parse error on \"}\"" }] });
    const client = await ThinFactoryWithGuardQuery.clientOf(githubApi);

    await assert.rejects(client.query("issue.graphql", { number: 42 }, ISSUE_SCHEMA), /issue\.graphql.*Parse error/);
  });
});
