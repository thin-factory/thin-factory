import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LinearGraphQLClient } from "../../../src/adapters/linear/linear-graphql-client.ts";
import { LinearTracker, MissingTrackerSetupError } from "../../../src/adapters/linear/linear-tracker.ts";

const TEAM_KEY = "FAC";

const WORKFLOW_STATES = {
  workflowStates: {
    nodes: [
      { id: "state-backlog", name: "Backlog" },
      { id: "state-ready", name: "Ready" },
      { id: "state-building", name: "Building" },
    ],
  },
};

interface GraphQLRequest {
  readonly query: string;
  readonly variables: unknown;
}

class ScriptedLinear {
  readonly requests: GraphQLRequest[] = [];
  private readonly responses: unknown[];

  constructor(responses: readonly unknown[]) {
    this.responses = [...responses];
  }

  tracker(): LinearTracker {
    return new LinearTracker(new LinearGraphQLClient("lin_api_test", this.fetch), TEAM_KEY);
  }

  request(index: number): GraphQLRequest {
    const request = this.requests[index];
    assert.ok(request, `Linear received no request ${String(index)}`);
    return request;
  }

  private readonly fetch: typeof fetch = (_input, init) => {
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    this.requests.push(body as GraphQLRequest);
    return Promise.resolve(new Response(JSON.stringify({ data: this.responses.shift() })));
  };
}

function linearIssue(fields: { readonly identifier: string; readonly priority: number; readonly sortOrder: number }) {
  return { id: `id-${fields.identifier}`, title: `Title ${fields.identifier}`, description: "Details.", ...fields };
}

describe("LinearTracker.listIssues", () => {
  it("lists the team's Issues in the workflow state named like the Status", async () => {
    const linear = new ScriptedLinear([
      WORKFLOW_STATES,
      { issues: { nodes: [linearIssue({ identifier: "FAC-1", priority: 2, sortOrder: -3.5 })] } },
    ]);

    const issues = await linear.tracker().listIssues("Ready");

    assert.deepEqual(linear.request(0).variables, { teamKey: TEAM_KEY });
    assert.deepEqual(linear.request(1).variables, { stateId: "state-ready" });
    assert.deepEqual(issues, [
      {
        id: "id-FAC-1",
        identifier: "FAC-1",
        title: "Title FAC-1",
        description: "Details.",
        status: "Ready",
        priority: "high",
        rank: -3.5,
      },
    ]);
  });

  it("maps Linear priorities 0 to 4 to none, urgent, high, medium and low", async () => {
    const linearPriorities = [0, 1, 2, 3, 4];
    const linear = new ScriptedLinear([
      WORKFLOW_STATES,
      {
        issues: {
          nodes: linearPriorities.map((priority) => linearIssue({ identifier: `FAC-${String(priority)}`, priority, sortOrder: 0 })),
        },
      },
    ]);

    const issues = await linear.tracker().listIssues("Ready");

    assert.deepEqual(
      issues.map((issue) => issue.priority),
      ["none", "urgent", "high", "medium", "low"],
    );
  });

  it("reads a missing description as empty", async () => {
    const issueWithoutDescription = { ...linearIssue({ identifier: "FAC-1", priority: 0, sortOrder: 0 }), description: null };
    const linear = new ScriptedLinear([WORKFLOW_STATES, { issues: { nodes: [issueWithoutDescription] } }]);

    const issues = await linear.tracker().listIssues("Ready");

    assert.equal(issues[0]?.description, "");
  });

  it("asks to run factory init when the team has no workflow state for the Status", async () => {
    const linear = new ScriptedLinear([WORKFLOW_STATES]);

    await assert.rejects(linear.tracker().listIssues("In Review"), (error: unknown) => {
      assert.ok(error instanceof MissingTrackerSetupError);
      assert.match(error.message, /In Review/);
      assert.match(error.message, /run `factory init`/);
      return true;
    });
  });
});

describe("LinearTracker.setStatus", () => {
  it("moves the Issue to the workflow state named like the Status", async () => {
    const linear = new ScriptedLinear([WORKFLOW_STATES, { issueUpdate: { success: true } }]);

    await linear.tracker().setStatus("id-FAC-1", "Building");

    assert.match(linear.request(1).query, /issueUpdate\(id: \$issueId, input: \{ stateId: \$stateId \}\)/);
    assert.deepEqual(linear.request(1).variables, { issueId: "id-FAC-1", stateId: "state-building" });
  });
});

describe("LinearTracker.comment", () => {
  it("creates a comment on the Issue", async () => {
    const linear = new ScriptedLinear([{ commentCreate: { success: true } }]);

    await linear.tracker().comment("id-FAC-1", "Factory build succeeded.");

    assert.match(linear.request(0).query, /commentCreate\(input: \{ issueId: \$issueId, body: \$body \}\)/);
    assert.deepEqual(linear.request(0).variables, { issueId: "id-FAC-1", body: "Factory build succeeded." });
  });
});

describe("LinearTracker.linkPullRequest", () => {
  it("attaches the PR to the Issue", async () => {
    const linear = new ScriptedLinear([{ attachmentCreate: { success: true } }]);
    const url = "https://github.com/mohasarc/kudospage/pull/7";

    await linear.tracker().linkPullRequest("id-FAC-1", { number: 7, url });

    assert.match(linear.request(0).query, /attachmentCreate\(input: \{ issueId: \$issueId, url: \$url, title: \$title \}\)/);
    assert.deepEqual(linear.request(0).variables, { issueId: "id-FAC-1", url, title: "PR #7" });
  });
});
