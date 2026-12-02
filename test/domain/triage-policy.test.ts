import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Issue } from "../../src/domain/issue.ts";
import { TriagePolicy } from "../../src/domain/triage-policy.ts";
import type { TriageProposal } from "../../src/domain/triage-proposal.ts";

const BACKLOG_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Kudos",
  description: "",
  status: "Backlog",
  priority: "none",
  rank: 4,
  held: false,
  needsOwner: false,
  blockers: [],
};

const PROPOSAL: TriageProposal = { issueId: BACKLOG_ISSUE.id, fieldWrites: {}, labels: [], ready: false };

const ACCEPTANCE_CRITERIA = "## Acceptance criteria\n\n- A kudos shows on the page after posting.";

describe("TriagePolicy.apply fields", () => {
  it("writes proposed fields that are empty", () => {
    const fieldWrites = { description: ACCEPTANCE_CRITERIA, priority: "high" } as const;

    const changes = TriagePolicy.apply(BACKLOG_ISSUE, { ...PROPOSAL, fieldWrites });

    assert.deepEqual(changes.fieldWrites, fieldWrites);
    assert.deepEqual(changes.suggestions, []);
  });

  it("counts a blank title or description as empty", () => {
    const blankIssue: Issue = { ...BACKLOG_ISSUE, title: " ", description: "\n" };

    const changes = TriagePolicy.apply(blankIssue, { ...PROPOSAL, fieldWrites: { title: "Let visitors leave kudos", description: ACCEPTANCE_CRITERIA } });

    assert.deepEqual(changes.fieldWrites, { title: "Let visitors leave kudos", description: ACCEPTANCE_CRITERIA });
  });

  it("turns proposals for filled fields into suggestions instead of writes", () => {
    const ownerIssue: Issue = { ...BACKLOG_ISSUE, description: "Visitors can post a kudos message.", priority: "low" };

    const changes = TriagePolicy.apply(ownerIssue, { ...PROPOSAL, fieldWrites: { title: "Let visitors leave kudos", description: ACCEPTANCE_CRITERIA, priority: "high" } });

    assert.deepEqual(changes.fieldWrites, {});
    assert.deepEqual(changes.suggestions, [
      "Suggested title:\n\nLet visitors leave kudos",
      `Suggested description:\n\n${ACCEPTANCE_CRITERIA}`,
      "Suggested priority:\n\nhigh",
    ]);
  });

  it("counts the priority none as empty", () => {
    const changes = TriagePolicy.apply({ ...BACKLOG_ISSUE, priority: "none" }, { ...PROPOSAL, fieldWrites: { priority: "medium" } });

    assert.deepEqual(changes.fieldWrites, { priority: "medium" });
  });

  it("keeps the proposal's own suggestion after the suggestions for filled fields", () => {
    const changes = TriagePolicy.apply(
      { ...BACKLOG_ISSUE, priority: "low" },
      { ...PROPOSAL, fieldWrites: { priority: "high" }, suggestion: "Split the moderation part into its own Issue." },
    );

    assert.deepEqual(changes.suggestions, ["Suggested priority:\n\nhigh", "Split the moderation part into its own Issue."]);
  });

  it("passes the proposed labels, rank and Ready through", () => {
    const changes = TriagePolicy.apply(BACKLOG_ISSUE, { ...PROPOSAL, labels: ["frontend"], rank: 2, ready: true });

    assert.deepEqual(changes.labels, ["frontend"]);
    assert.equal(changes.rank, 2);
    assert.equal(changes.makeReady, true);
  });
});

describe("TriagePolicy.apply labels", () => {
  it("drops the Factory's own labels from the proposed labels and keeps the rest", () => {
    const changes = TriagePolicy.apply(BACKLOG_ISSUE, { ...PROPOSAL, labels: ["frontend", "owner-held", "needs-owner", "self-healing", "kudos"] });

    assert.deepEqual(changes.labels, ["frontend", "kudos"]);
  });
});

describe("TriagePolicy.apply Ready", () => {
  it("never readies a Held Issue, while keeping its rank, labels and writes to empty fields", () => {
    const heldIssue: Issue = { ...BACKLOG_ISSUE, held: true };

    const changes = TriagePolicy.apply(heldIssue, { ...PROPOSAL, fieldWrites: { priority: "high" }, labels: ["frontend"], rank: 2, ready: true });

    assert.equal(changes.makeReady, false);
    assert.deepEqual(changes.fieldWrites, { priority: "high" });
    assert.deepEqual(changes.labels, ["frontend"]);
    assert.equal(changes.rank, 2);
  });

  it("never readies a needs-owner Issue, so the Owner decides before its Gate rounds reset", () => {
    const changes = TriagePolicy.apply({ ...BACKLOG_ISSUE, needsOwner: true }, { ...PROPOSAL, rank: 2, ready: true });

    assert.equal(changes.makeReady, false);
    assert.equal(changes.rank, 2);
  });

  it("readies an Issue that is neither Held nor needs-owner when the proposal says so", () => {
    assert.equal(TriagePolicy.apply(BACKLOG_ISSUE, { ...PROPOSAL, ready: true }).makeReady, true);
    assert.equal(TriagePolicy.apply(BACKLOG_ISSUE, PROPOSAL).makeReady, false);
  });
});

describe("TriagePolicy.apply rank", () => {
  it("drops a proposed rank equal to the Issue's rank, so an unchanged Issue gets no write", () => {
    const changes = TriagePolicy.apply(BACKLOG_ISSUE, { ...PROPOSAL, rank: BACKLOG_ISSUE.rank });

    assert.equal(changes.rank, undefined);
    assert.equal(TriagePolicy.apply(BACKLOG_ISSUE, { ...PROPOSAL, rank: BACKLOG_ISSUE.rank + 1 }).rank, BACKLOG_ISSUE.rank + 1);
  });
});
