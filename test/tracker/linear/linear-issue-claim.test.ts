import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { LinearGuardClient } from "../../../src/tracker/linear/linear-guard-client.ts";
import { LinearIssueClaim } from "../../../src/tracker/linear/linear-issue-claim.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

const FIXING_STATE = { data: { issue: { team: { key: "OPS", states: { nodes: [{ id: "state-fixing" }] } } } } };

class GuardQuery {
  static read(fileName: string): Promise<string> {
    return readFile(new URL(`../../../providers/tracker/linear/guard-queries/${fileName}`, import.meta.url), "utf8");
  }
}

describe("LinearIssueClaim.moveTo", () => {
  it("moves the Issue to the named state of the Issue's own team", async () => {
    const linearApi = GraphqlApiStub.answering(FIXING_STATE, { data: { issueUpdate: { success: true } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    await new LinearIssueClaim(client).moveTo("issue-42", "Fixing");

    assert.deepEqual(
      linearApi.requests.map((request) => request.body),
      [
        { query: await GuardQuery.read("issue-team-states.graphql"), variables: { issueId: "issue-42", name: "Fixing" } },
        { query: await GuardQuery.read("move-issue.graphql"), variables: { issueId: "issue-42", stateId: "state-fixing" } },
      ],
    );
  });
});

describe("LinearIssueClaim.moveTo failures", () => {
  it("fails naming the team when it has no state of that name, and moves nothing", async () => {
    const linearApi = GraphqlApiStub.answering({ data: { issue: { team: { key: "OPS", states: { nodes: [] } } } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    await assert.rejects(new LinearIssueClaim(client).moveTo("issue-42", "Fixing"), /team OPS has no Fixing state/);
    assert.equal(linearApi.requests.length, 1);
  });

  it("fails when Linear doesn't move the Issue", async () => {
    const linearApi = GraphqlApiStub.answering(FIXING_STATE, { data: { issueUpdate: { success: false } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    await assert.rejects(new LinearIssueClaim(client).moveTo("issue-42", "Fixing"), /issue-42.*Fixing/);
  });
});
