import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { LinearGuardClient } from "../../src/guards/linear-guard-client.ts";
import { LinearIssueClaim } from "../../src/guards/linear-issue-claim.ts";
import { LinearApiStub } from "../support/linear-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

const IN_PROGRESS_STATE = { data: { workflowStates: { nodes: [{ id: "state-in-progress" }] } } };

class GuardQuery {
  static read(fileName: string): Promise<string> {
    return readFile(new URL(`../../providers/linear/guard-queries/${fileName}`, import.meta.url), "utf8");
  }
}

describe("LinearIssueClaim.moveToInProgress", () => {
  it("moves the Issue to the In Progress state of the Project's team", async () => {
    const linearApi = LinearApiStub.answering(IN_PROGRESS_STATE, { data: { issueUpdate: { success: true } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    await new LinearIssueClaim(client, "KUD").moveToInProgress("issue-42");

    assert.deepEqual(
      linearApi.requests.map((request) => request.body),
      [
        { query: await GuardQuery.read("workflow-states.graphql"), variables: { team: "KUD", name: "In Progress" } },
        { query: await GuardQuery.read("move-issue.graphql"), variables: { issueId: "issue-42", stateId: "state-in-progress" } },
      ],
    );
  });
});

describe("LinearIssueClaim.moveToInProgress failures", () => {
  it("fails naming the team when it has no In Progress state, and moves nothing", async () => {
    const linearApi = LinearApiStub.answering({ data: { workflowStates: { nodes: [] } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    await assert.rejects(new LinearIssueClaim(client, "KUD").moveToInProgress("issue-42"), /KUD has no In Progress state/);
    assert.equal(linearApi.requests.length, 1);
  });

  it("fails when Linear doesn't move the Issue", async () => {
    const linearApi = LinearApiStub.answering(IN_PROGRESS_STATE, { data: { issueUpdate: { success: false } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    await assert.rejects(new LinearIssueClaim(client, "KUD").moveToInProgress("issue-42"), /issue-42.*In Progress/);
  });
});
