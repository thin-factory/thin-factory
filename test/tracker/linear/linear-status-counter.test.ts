import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { LinearGuardClient } from "../../../src/tracker/linear/linear-guard-client.ts";
import { LinearStatusCounter } from "../../../src/tracker/linear/linear-status-counter.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

const UTC_MIDNIGHT = new Date("2026-12-02T00:00:00.000Z");

class LinearFixture {
  static async read(fileName: string): Promise<object> {
    return JSON.parse(await readFile(new URL(`../../fixtures/linear-api/${fileName}`, import.meta.url), "utf8")) as object;
  }
}

class GuardQuery {
  static read(fileName: string): Promise<string> {
    return readFile(new URL(`../../../providers/tracker/linear/guard-queries/${fileName}`, import.meta.url), "utf8");
  }
}

class IssuePage {
  static of(issueCount: number, endCursor: string | null = null): object {
    const nodes = Array.from({ length: issueCount }, (_unused, index) => ({ id: `issue-${String(index)}` }));
    return { data: { issues: { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } } } };
  }
}

class StatusCounting {
  static counterOf(linearApi: GraphqlApiStub): LinearStatusCounter {
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });
    return new LinearStatusCounter(client, "1a2b3c4d5e6f");
  }
}

describe("LinearStatusCounter.countIssuesIn", () => {
  it("counts the project's Issues in the status", async () => {
    const linearApi = GraphqlApiStub.answering(IssuePage.of(4));

    const count = await StatusCounting.counterOf(linearApi).countIssuesIn("In Review");

    assert.equal(count, 4);
    assert.deepEqual(
      linearApi.requests.map((request) => request.body),
      [{ query: await GuardQuery.read("issues-by-status.graphql"), variables: { project: "1a2b3c4d5e6f", status: "In Review", first: LinearStatusCounter.ISSUE_PAGE_SIZE, after: null } }],
    );
  });

  it("counts every page of the status", async () => {
    const linearApi = GraphqlApiStub.answering(IssuePage.of(2, "cursor-2"), IssuePage.of(1));

    const count = await StatusCounting.counterOf(linearApi).countIssuesIn("In Progress");

    assert.equal(count, 3);
    assert.deepEqual(linearApi.requests[1]?.body.variables, { project: "1a2b3c4d5e6f", status: "In Progress", first: LinearStatusCounter.ISSUE_PAGE_SIZE, after: "cursor-2" });
  });
});

describe("LinearStatusCounter.countMovesIntoSince", () => {
  it("counts moves into the status since the moment over the project's Issues updated since then", async () => {
    const linearApi = GraphqlApiStub.answering(await LinearFixture.read("moves-into-status-since.json"));

    const count = await StatusCounting.counterOf(linearApi).countMovesIntoSince("In Progress", UTC_MIDNIGHT);

    assert.equal(count, 2);
    assert.deepEqual(linearApi.requests[0]?.body, {
      query: await GuardQuery.read("moves-into-status-since.graphql"),
      variables: { project: "1a2b3c4d5e6f", since: UTC_MIDNIGHT.toISOString(), first: LinearStatusCounter.ISSUE_PAGE_SIZE, historyFirst: LinearStatusCounter.HISTORY_PAGE_SIZE, after: null },
    });
  });

  it("counts only moves into the status it is given", async () => {
    const linearApi = GraphqlApiStub.answering(await LinearFixture.read("moves-into-status-since.json"));

    const count = await StatusCounting.counterOf(linearApi).countMovesIntoSince("Fixing", UTC_MIDNIGHT);

    assert.equal(count, 1);
  });
});
