import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LinearGraphQLClient } from "../../../src/adapters/linear/linear-graphql-client.ts";
import { LinearTracker, MissingTrackerSetupError } from "../../../src/adapters/linear/linear-tracker.ts";
import { ISSUE_STATUSES } from "../../../src/domain/issue.ts";
import { RunComment } from "../../../src/domain/run-comment.ts";
import type { RunRecord } from "../../../src/domain/run-record.ts";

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
  return { id: `id-${fields.identifier}`, title: `Title ${fields.identifier}`, description: "Details.", labels: { nodes: [] }, inverseRelations: { nodes: [] }, ...fields };
}

function inverseRelation(type: string, issueId: string, stateName: string, stateType = "started") {
  return { type, issue: { id: issueId, state: { name: stateName, type: stateType } } };
}

interface StateCreationInput {
  readonly teamId: string;
  readonly name: string;
  readonly type: string;
}

class StateCreation {
  static inputsOf(requests: readonly GraphQLRequest[]): StateCreationInput[] {
    return requests.map((request) => (request.variables as { readonly input: StateCreationInput }).input);
  }
}

function labeledLinearIssue(identifier: string, labelNames: readonly string[]) {
  return { ...linearIssue({ identifier, priority: 0, sortOrder: 0 }), labels: { nodes: labelNames.map((name) => ({ name })) } };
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
        held: false,
        needsOwner: false,
        blockers: [],
      },
    ]);
  });

  it("reads the owner-held label as held", async () => {
    const linear = new ScriptedLinear([
      WORKFLOW_STATES,
      { issues: { nodes: [labeledLinearIssue("FAC-1", ["frontend", "owner-held"]), labeledLinearIssue("FAC-2", ["frontend"])] } },
    ]);

    const issues = await linear.tracker().listIssues("Ready");

    assert.match(linear.request(1).query, /labels \{ nodes \{ name \} \}/);
    assert.deepEqual(
      issues.map((issue) => issue.held),
      [true, false],
    );
  });

  it("reads the needs-owner label as needsOwner", async () => {
    const linear = new ScriptedLinear([
      WORKFLOW_STATES,
      { issues: { nodes: [labeledLinearIssue("FAC-1", ["needs-owner"]), labeledLinearIssue("FAC-2", ["owner-held"])] } },
    ]);

    const issues = await linear.tracker().listIssues("Backlog");

    assert.deepEqual(
      issues.map((issue) => [issue.needsOwner, issue.held]),
      [
        [true, false],
        [false, true],
      ],
    );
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

describe("LinearTracker.listIssues blockers", () => {
  it("reads the Issues that block it, with their Status, from its inverse blocks relations", async () => {
    const blockedIssue = {
      ...linearIssue({ identifier: "FAC-1", priority: 0, sortOrder: 0 }),
      inverseRelations: {
        nodes: [
          inverseRelation("blocks", "id-FAC-2", "In Review"),
          inverseRelation("blocks", "id-OPS-7", "Done"),
          inverseRelation("related", "id-FAC-3", "Ready"),
        ],
      },
    };
    const linear = new ScriptedLinear([WORKFLOW_STATES, { issues: { nodes: [blockedIssue] } }]);

    const issues = await linear.tracker().listIssues("Ready");

    assert.match(linear.request(1).query, /inverseRelations \{ nodes \{ type issue \{ id state \{ name type \} \} \} \}/);
    assert.deepEqual(issues[0]?.blockers, [
      { id: "id-FAC-2", status: "In Review" },
      { id: "id-OPS-7", status: "Done" },
    ]);
  });

  it("reads a blocker in a state outside the Factory's Statuses as Backlog", async () => {
    const blockedIssue = {
      ...linearIssue({ identifier: "FAC-1", priority: 0, sortOrder: 0 }),
      inverseRelations: { nodes: [inverseRelation("blocks", "id-OPS-8", "In Progress")] },
    };
    const linear = new ScriptedLinear([WORKFLOW_STATES, { issues: { nodes: [blockedIssue] } }]);

    const issues = await linear.tracker().listIssues("Ready");

    assert.deepEqual(issues[0]?.blockers, [{ id: "id-OPS-8", status: "Backlog" }]);
  });

  it("reads a blocker in a completed or canceled state outside the Factory's Statuses as Done or Canceled", async () => {
    const blockedIssue = {
      ...linearIssue({ identifier: "FAC-1", priority: 0, sortOrder: 0 }),
      inverseRelations: {
        nodes: [inverseRelation("blocks", "id-OPS-8", "Shipped", "completed"), inverseRelation("blocks", "id-OPS-9", "Duplicate", "canceled")],
      },
    };
    const linear = new ScriptedLinear([WORKFLOW_STATES, { issues: { nodes: [blockedIssue] } }]);

    const issues = await linear.tracker().listIssues("Ready");

    assert.deepEqual(issues[0]?.blockers, [
      { id: "id-OPS-8", status: "Done" },
      { id: "id-OPS-9", status: "Canceled" },
    ]);
  });
});

describe("LinearTracker.findIssue", () => {
  it("finds the team's Issue by its number and reads its Status from its workflow state", async () => {
    const linearNode = { ...linearIssue({ identifier: "FAC-12", priority: 2, sortOrder: 4 }), state: { name: "In Review" } };
    const linear = new ScriptedLinear([{ issues: { nodes: [linearNode] } }]);

    const issue = await linear.tracker().findIssue("FAC-12");

    assert.match(linear.request(0).query, /issues\(filter: \{ team: \{ key: \{ eq: \$teamKey \} \}, number: \{ eq: \$number \} \}/);
    assert.match(linear.request(0).query, /state \{ name \}/);
    assert.deepEqual(linear.request(0).variables, { teamKey: TEAM_KEY, number: 12 });
    assert.deepEqual(issue, {
      id: "id-FAC-12",
      identifier: "FAC-12",
      title: "Title FAC-12",
      description: "Details.",
      status: "In Review",
      priority: "high",
      rank: 4,
      held: false,
      needsOwner: false,
      blockers: [],
    });
  });

  it("finds nothing when the team has no Issue with that number", async () => {
    const linear = new ScriptedLinear([{ issues: { nodes: [] } }]);

    assert.equal(await linear.tracker().findIssue("FAC-404"), undefined);
  });

  it("finds nothing, without asking Linear, for an identifier outside the team", async () => {
    const linear = new ScriptedLinear([]);

    assert.equal(await linear.tracker().findIssue("OPS-12"), undefined);
    assert.equal(await linear.tracker().findIssue("FAC-12-kudos"), undefined);
    assert.equal(linear.requests.length, 0);
  });

  it("rejects an Issue in a workflow state outside the Factory's Statuses, naming both", async () => {
    const linearNode = { ...linearIssue({ identifier: "FAC-12", priority: 0, sortOrder: 0 }), state: { name: "In Progress" } };
    const linear = new ScriptedLinear([{ issues: { nodes: [linearNode] } }]);

    await assert.rejects(linear.tracker().findIssue("FAC-12"), /FAC-12.*In Progress/);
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

describe("LinearTracker.updateFields", () => {
  it("writes the given title, description and priority, mapping the priority to Linear's number", async () => {
    const linear = new ScriptedLinear([{ issueUpdate: { success: true } }]);

    await linear.tracker().updateFields("id-FAC-1", { title: "Let visitors leave kudos", description: "- A kudos shows on the page.", priority: "high" });

    assert.match(linear.request(0).query, /issueUpdate\(id: \$issueId, input: \$input\)/);
    assert.deepEqual(linear.request(0).variables, {
      issueId: "id-FAC-1",
      input: { title: "Let visitors leave kudos", description: "- A kudos shows on the page.", priority: 2 },
    });
  });

  it("writes only the fields it is given", async () => {
    const linear = new ScriptedLinear([{ issueUpdate: { success: true } }, { issueUpdate: { success: true } }]);

    await linear.tracker().updateFields("id-FAC-1", { priority: "low" });
    await linear.tracker().updateFields("id-FAC-1", { description: "Details." });

    assert.deepEqual(linear.request(0).variables, { issueId: "id-FAC-1", input: { priority: 4 } });
    assert.deepEqual(linear.request(1).variables, { issueId: "id-FAC-1", input: { description: "Details." } });
  });
});

describe("LinearTracker.setRank", () => {
  it("sets the Issue's sort order to the rank", async () => {
    const linear = new ScriptedLinear([{ issueUpdate: { success: true } }]);

    await linear.tracker().setRank("id-FAC-1", -2.5);

    assert.match(linear.request(0).query, /issueUpdate\(id: \$issueId, input: \{ sortOrder: \$rank \}\)/);
    assert.deepEqual(linear.request(0).variables, { issueId: "id-FAC-1", rank: -2.5 });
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

describe("LinearTracker.listComments", () => {
  const ownerComment = { body: "Keep the kudos short.", createdAt: "2026-12-02T08:00:00.000Z" };
  const runComment = { body: "Factory build succeeded.", createdAt: "2026-12-02T09:20:00.000Z" };

  it("reads the body and creation time of every comment on the Issue", async () => {
    const linear = new ScriptedLinear([{ comments: { nodes: [ownerComment, runComment], pageInfo: { hasNextPage: false, endCursor: null } } }]);

    const comments = await linear.tracker().listComments("id-FAC-1");

    assert.match(linear.request(0).query, /comments\(filter: \{ issue: \{ id: \{ eq: \$issueId \} \} \}, /);
    assert.deepEqual(linear.request(0).variables, { issueId: "id-FAC-1", after: null });
    assert.deepEqual(comments, [ownerComment, runComment]);
  });

  it("reads every page of comments", async () => {
    const linear = new ScriptedLinear([
      { comments: { nodes: [ownerComment], pageInfo: { hasNextPage: true, endCursor: "cursor-1" } } },
      { comments: { nodes: [runComment], pageInfo: { hasNextPage: false, endCursor: null } } },
    ]);

    const comments = await linear.tracker().listComments("id-FAC-1");

    assert.deepEqual(linear.request(1).variables, { issueId: "id-FAC-1", after: "cursor-1" });
    assert.deepEqual(comments, [ownerComment, runComment]);
  });
});

describe("LinearTracker.addLabel", () => {
  it("adds the team's label named like the Factory label to the Issue", async () => {
    const linear = new ScriptedLinear([{ issueLabels: { nodes: [{ id: "label-needs-owner" }] } }, { issueAddLabel: { success: true } }]);

    await linear.tracker().addLabel("id-FAC-1", "needs-owner");

    assert.match(linear.request(0).query, /issueLabels\(filter: \{ name: \{ eq: \$name \}, team: \{ key: \{ eq: \$teamKey \} \} \}\)/);
    assert.deepEqual(linear.request(0).variables, { teamKey: TEAM_KEY, name: "needs-owner" });
    assert.match(linear.request(1).query, /issueAddLabel\(id: \$issueId, labelId: \$labelId\)/);
    assert.deepEqual(linear.request(1).variables, { issueId: "id-FAC-1", labelId: "label-needs-owner" });
  });

  it("asks to run factory init when the team has no such label", async () => {
    const linear = new ScriptedLinear([{ issueLabels: { nodes: [] } }]);

    await assert.rejects(linear.tracker().addLabel("id-FAC-1", "needs-owner"), (error: unknown) => {
      assert.ok(error instanceof MissingTrackerSetupError);
      assert.match(error.message, /label named needs-owner/);
      assert.match(error.message, /run `factory init`/);
      return true;
    });
    assert.equal(linear.requests.length, 1);
  });
});

describe("LinearTracker.addLabels", () => {
  it("adds each of the team's labels with the given names to the Issue", async () => {
    const linear = new ScriptedLinear([
      { issueLabels: { nodes: [{ id: "label-frontend" }] } },
      { issueLabels: { nodes: [{ id: "label-kudos" }] } },
      { issueAddLabel: { success: true } },
      { issueAddLabel: { success: true } },
    ]);

    const missingLabels = await linear.tracker().addLabels("id-FAC-1", ["frontend", "kudos"]);

    assert.deepEqual(missingLabels, []);
    assert.deepEqual(
      linear.requests.map((request) => request.variables),
      [
        { teamKey: TEAM_KEY, name: "frontend" },
        { teamKey: TEAM_KEY, name: "kudos" },
        { issueId: "id-FAC-1", labelId: "label-frontend" },
        { issueId: "id-FAC-1", labelId: "label-kudos" },
      ],
    );
  });

  it("adds the labels the team has and returns the names of those it lacks, creating none", async () => {
    const linear = new ScriptedLinear([
      { issueLabels: { nodes: [] } },
      { issueLabels: { nodes: [{ id: "label-frontend" }] } },
      { issueAddLabel: { success: true } },
    ]);

    const missingLabels = await linear.tracker().addLabels("id-FAC-1", ["invented", "frontend"]);

    assert.deepEqual(missingLabels, ["invented"]);
    assert.equal(linear.requests.length, 3);
    assert.deepEqual(linear.request(2).variables, { issueId: "id-FAC-1", labelId: "label-frontend" });
  });
});

describe("LinearTracker.ensureStatuses", () => {
  it("creates only the workflow states the team lacks, in the team found by its key", async () => {
    const linear = new ScriptedLinear([
      WORKFLOW_STATES,
      { teams: { nodes: [{ id: "team-fac" }] } },
      ...[1, 2, 3, 4].map(() => ({ workflowStateCreate: { success: true } })),
    ]);

    const outcome = await linear.tracker().ensureStatuses();

    assert.deepEqual(outcome.created, ["Idea", "In Review", "Done", "Canceled"]);
    assert.match(linear.request(1).query, /teams\(filter: \{ key: \{ eq: \$teamKey \} \}\)/);
    assert.deepEqual(linear.request(1).variables, { teamKey: TEAM_KEY });
    assert.match(linear.request(2).query, /workflowStateCreate\(input: \$input\)/);
    assert.deepEqual(
      StateCreation.inputsOf(linear.requests.slice(2)).map(({ teamId, name }) => ({ teamId, name })),
      ["Idea", "In Review", "Done", "Canceled"].map((name) => ({ teamId: "team-fac", name })),
    );
  });

  it("creates each Status as a workflow state of Linear's type for it", async () => {
    const linear = new ScriptedLinear([
      { workflowStates: { nodes: [] } },
      { teams: { nodes: [{ id: "team-fac" }] } },
      ...ISSUE_STATUSES.map(() => ({ workflowStateCreate: { success: true } })),
    ]);

    await linear.tracker().ensureStatuses();

    assert.deepEqual(
      StateCreation.inputsOf(linear.requests.slice(2)).map(({ name, type }) => ({ name, type })),
      [
        { name: "Idea", type: "backlog" },
        { name: "Backlog", type: "backlog" },
        { name: "Ready", type: "unstarted" },
        { name: "Building", type: "started" },
        { name: "In Review", type: "started" },
        { name: "Done", type: "completed" },
        { name: "Canceled", type: "canceled" },
      ],
    );
  });

  it("creates nothing when the team has every Status", async () => {
    const linear = new ScriptedLinear([{ workflowStates: { nodes: ISSUE_STATUSES.map((status) => ({ id: `state-${status}`, name: status })) } }]);

    const outcome = await linear.tracker().ensureStatuses();

    assert.deepEqual(outcome.created, []);
    assert.equal(linear.requests.length, 1);
  });

  it("names the team key when no team has it", async () => {
    const linear = new ScriptedLinear([{ workflowStates: { nodes: [] } }, { teams: { nodes: [] } }]);

    await assert.rejects(linear.tracker().ensureStatuses(), /No Linear team has the key FAC/);
  });
});

describe("LinearTracker.ensureLabels", () => {
  it("creates only the Factory labels the team lacks, in the team found by its key", async () => {
    const linear = new ScriptedLinear([
      { issueLabels: { nodes: [{ id: "label-owner-held" }] } },
      { issueLabels: { nodes: [] } },
      { issueLabels: { nodes: [] } },
      { teams: { nodes: [{ id: "team-fac" }] } },
      { issueLabelCreate: { success: true } },
      { issueLabelCreate: { success: true } },
    ]);

    const outcome = await linear.tracker().ensureLabels();

    assert.deepEqual(outcome.created, ["needs-owner", "self-healing"]);
    assert.deepEqual(
      linear.requests.slice(0, 3).map((request) => request.variables),
      ["owner-held", "needs-owner", "self-healing"].map((name) => ({ teamKey: TEAM_KEY, name })),
    );
    assert.match(linear.request(4).query, /issueLabelCreate\(input: \{ teamId: \$teamId, name: \$name \}\)/);
    assert.deepEqual(
      linear.requests.slice(4).map((request) => request.variables),
      ["needs-owner", "self-healing"].map((name) => ({ teamId: "team-fac", name })),
    );
  });

  it("creates nothing when the team has every Factory label", async () => {
    const linear = new ScriptedLinear(["owner-held", "needs-owner", "self-healing"].map((name) => ({ issueLabels: { nodes: [{ id: `label-${name}` }] } })));

    const outcome = await linear.tracker().ensureLabels();

    assert.deepEqual(outcome.created, []);
    assert.equal(linear.requests.length, 3);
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

describe("LinearTracker.listRunRecords", () => {
  const record: RunRecord = {
    step: "build",
    result: "succeeded",
    startedAt: "2026-12-02T09:00:00.000Z",
    endedAt: "2026-12-02T09:20:00.000Z",
    from: "ready",
  };
  const since = new Date("2026-12-02T00:00:00.000Z");
  const lastPage = { hasNextPage: false, endCursor: null };
  const teamRunCommentFilter = {
    createdAt: { gte: since.toISOString() },
    body: { contains: "<!-- factory-run " },
    issue: { team: { key: { eq: TEAM_KEY } } },
  };

  it("asks for the team's run comments created since the given time", async () => {
    const linear = new ScriptedLinear([{ comments: { nodes: [], pageInfo: lastPage } }]);

    await linear.tracker().listRunRecords({ since });

    assert.match(linear.request(0).query, /comments\(filter: \$filter, /);
    assert.deepEqual(linear.request(0).variables, { filter: teamRunCommentFilter, after: null });
  });

  it("asks for only the given Issue's run comments, of any age", async () => {
    const linear = new ScriptedLinear([{ comments: { nodes: [], pageInfo: lastPage } }]);

    await linear.tracker().listRunRecords({ issueId: "id-FAC-1" });

    assert.deepEqual(linear.request(0).variables, {
      filter: { body: { contains: "<!-- factory-run " }, issue: { team: { key: { eq: TEAM_KEY } }, id: { eq: "id-FAC-1" } } },
      after: null,
    });
  });

  it("parses the run records of marked comments with their Issue and skips the rest", async () => {
    const linear = new ScriptedLinear([
      {
        comments: {
          nodes: [
            { body: RunComment.format(record), issue: { id: "id-FAC-1" } },
            { body: "Quoting <!-- factory-run  without a record.", issue: { id: "id-FAC-1" } },
            { body: RunComment.format(record), issue: null },
          ],
          pageInfo: lastPage,
        },
      },
    ]);

    const runRecords = await linear.tracker().listRunRecords({ since });

    assert.deepEqual(runRecords, [{ ...record, issueId: "id-FAC-1" }]);
  });

  it("reads every page of comments", async () => {
    const linear = new ScriptedLinear([
      { comments: { nodes: [{ body: RunComment.format(record), issue: { id: "id-FAC-1" } }], pageInfo: { hasNextPage: true, endCursor: "cursor-1" } } },
      { comments: { nodes: [{ body: RunComment.format(record), issue: { id: "id-FAC-2" } }], pageInfo: lastPage } },
    ]);

    const runRecords = await linear.tracker().listRunRecords({ since });

    assert.deepEqual(linear.request(1).variables, { filter: teamRunCommentFilter, after: "cursor-1" });
    assert.deepEqual(
      runRecords.map((runRecord) => runRecord.issueId),
      ["id-FAC-1", "id-FAC-2"],
    );
  });
});
