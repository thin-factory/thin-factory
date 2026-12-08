import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { GithubIssueClaim } from "../../../src/tracker/github/github-issue-claim.ts";
import { GithubProjectScope } from "../../../src/tracker/github/github-project-scope.ts";
import { GithubTrackerClient } from "../../../src/tracker/github/github-tracker-client.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

const STATUS_FIELD = { id: "PVTSSF_status", options: [{ id: "opt-todo", name: "Todo" }, { id: "opt-in-progress", name: "In Progress" }] };

const ITEM_MOVED = { data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: "PVTI_42" } } } };

class GuardQuery {
  static read(fileName: string): Promise<string> {
    return readFile(new URL(`../../../providers/tracker/github/guard-queries/${fileName}`, import.meta.url), "utf8");
  }
}

class ClaimTargetAnswer {
  static of(options: { readonly statusField?: object | null; readonly projectItems?: readonly object[] } = {}): object {
    const projectItems = options.projectItems ?? [{ id: "PVTI_other", project: { id: "PVT_other" } }, { id: "PVTI_42", project: { id: "PVT_7" } }];
    return { data: { organization: { projectV2: { id: "PVT_7", field: options.statusField ?? STATUS_FIELD } }, node: { projectItems: { nodes: projectItems } } } };
  }
}

class IssueClaimOf {
  static stub(githubApi: GraphqlApiStub): GithubIssueClaim {
    const client = new GithubTrackerClient({ token: "ghs_token", fetchImplementation: githubApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });
    return new GithubIssueClaim(client, new GithubProjectScope({ organization: "acme", number: 7 }, "acme/app"));
  }
}

describe("GithubIssueClaim.moveTo", () => {
  it("sets the Status of the Issue's item on the Project to the named option", async () => {
    const githubApi = GraphqlApiStub.answering(ClaimTargetAnswer.of(), ITEM_MOVED);

    await IssueClaimOf.stub(githubApi).moveTo("I_42", "In Progress");

    assert.deepEqual(
      githubApi.requests.map((request) => request.body),
      [
        { query: await GuardQuery.read("claim-target.graphql"), variables: { organization: "acme", number: 7, issueId: "I_42" } },
        { query: await GuardQuery.read("move-issue.graphql"), variables: { projectId: "PVT_7", itemId: "PVTI_42", fieldId: "PVTSSF_status", optionId: "opt-in-progress" } },
      ],
    );
  });
});

describe("GithubIssueClaim.moveTo failures", () => {
  it("fails naming the Project when its Status field has no option of that name, and moves nothing", async () => {
    const githubApi = GraphqlApiStub.answering(ClaimTargetAnswer.of({ statusField: { id: "PVTSSF_status", options: [{ id: "opt-todo", name: "Todo" }] } }));

    await assert.rejects(IssueClaimOf.stub(githubApi).moveTo("I_42", "In Progress"), /Project acme\/7 has no In Progress Status option/);
    assert.equal(githubApi.requests.length, 1);
  });

  it("fails naming the Project when the Issue has no item on it, and moves nothing", async () => {
    const githubApi = GraphqlApiStub.answering(ClaimTargetAnswer.of({ projectItems: [{ id: "PVTI_other", project: { id: "PVT_other" } }] }));

    await assert.rejects(IssueClaimOf.stub(githubApi).moveTo("I_42", "In Progress"), /Issue I_42 is not on Project acme\/7/);
    assert.equal(githubApi.requests.length, 1);
  });

  it("fails naming the Project when the organization has no such Project, and moves nothing", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { organization: { projectV2: null }, node: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a ProjectV2 with the number 7." }] });

    await assert.rejects(IssueClaimOf.stub(githubApi).moveTo("I_42", "In Progress"), /Project acme\/7 not found/);
    assert.equal(githubApi.requests.length, 1);
  });

  it("fails naming the Project when the organization doesn't exist, and moves nothing", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { organization: null, node: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to an Organization with the login of 'acme'." }] });

    await assert.rejects(IssueClaimOf.stub(githubApi).moveTo("I_42", "In Progress"), /Project acme\/7 not found/);
    assert.equal(githubApi.requests.length, 1);
  });

  it("fails naming the Project when it has no Status field", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { organization: { projectV2: { id: "PVT_7", field: null } }, node: { projectItems: { nodes: [] } } } });

    await assert.rejects(IssueClaimOf.stub(githubApi).moveTo("I_42", "In Progress"), /Project acme\/7 has no Status field/);
  });
});
