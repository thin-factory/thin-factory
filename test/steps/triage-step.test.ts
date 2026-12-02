import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { TriageProposal } from "../../src/domain/triage-proposal.ts";
import { TriageStep, type StartedTriage, type TriageEnvironment } from "../../src/steps/triage-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";

const STARTED_AT = new Date("2026-12-02T06:00:00.000Z");
const ENDED_AT = new Date("2026-12-02T06:20:00.000Z");
const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/44";
const PRIORITIES = ["Visitors first", "No new dependencies"];
const GUIDANCE = "Label frontend work frontend.";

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

const ACCEPTANCE_CRITERIA = "## Acceptance criteria\n\n- A kudos shows on the page after posting.";

class TriageScenarios {
  static create(issues: readonly Issue[], guidance?: string) {
    const tracker = new FakeTracker(issues);
    const clock = [STARTED_AT, ENDED_AT];
    const now = () => clock.shift() ?? ENDED_AT;
    const stepEnvironment = { now, caps: DEFAULT_CAPS, runLink: RUN_LINK, priorities: PRIORITIES };
    const environment: TriageEnvironment = guidance === undefined ? stepEnvironment : { ...stepEnvironment, guidance };
    return { tracker, step: new TriageStep({ tracker, codeHost: new FakeCodeHost() }, environment) };
  }

  static backlogIssue(identifier: string): Issue {
    return { ...BACKLOG_ISSUE, id: `id-${identifier}`, identifier };
  }

  static startedTriage(issues: readonly Issue[]): StartedTriage {
    return { issueIds: issues.map((issue) => issue.id), startedAt: STARTED_AT.toISOString() };
  }

  static proposal(issue: Issue, proposal: Partial<Omit<TriageProposal, "issueId">>): TriageProposal {
    return { issueId: issue.id, fieldWrites: {}, labels: [], ready: false, ...proposal };
  }
}

describe("TriageStep.start", () => {
  it("starts a Triage of the Backlog Issues only, with the Project's priorities and guidance", async () => {
    const backlog = [TriageScenarios.backlogIssue("FAC-1"), TriageScenarios.backlogIssue("FAC-2")];
    const idea: Issue = { ...TriageScenarios.backlogIssue("FAC-3"), status: "Idea" };
    const ready: Issue = { ...TriageScenarios.backlogIssue("FAC-4"), status: "Ready" };
    const { tracker, step } = TriageScenarios.create([...backlog, idea, ready], GUIDANCE);

    const outcome = await step.start();

    assert.deepEqual(outcome, {
      kind: "started",
      startedTriage: { issueIds: ["id-FAC-1", "id-FAC-2"], startedAt: STARTED_AT.toISOString() },
      input: { issues: backlog, priorities: PRIORITIES, guidance: GUIDANCE },
    });
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("leaves the guidance out of the input when the Project has none", async () => {
    const { step } = TriageScenarios.create([BACKLOG_ISSUE]);

    const outcome = await step.start();

    assert.ok(outcome.kind === "started");
    assert.deepEqual(outcome.input, { issues: [BACKLOG_ISSUE], priorities: PRIORITIES });
  });

  it("idles when the Backlog is empty, even with Ideas waiting", async () => {
    const { step } = TriageScenarios.create([{ ...BACKLOG_ISSUE, status: "Idea" }]);

    assert.deepEqual(await step.start(), { kind: "idle", reason: "no-backlog-issue" });
  });
});

describe("TriageStep.finish", () => {
  it("applies writes to empty fields, labels, rank and Ready, judging fields on a fresh Tracker read", async () => {
    const first = TriageScenarios.backlogIssue("FAC-1");
    const second = TriageScenarios.backlogIssue("FAC-2");
    const { tracker, step } = TriageScenarios.create([first, second]);
    const startedTriage = TriageScenarios.startedTriage([first, second]);
    await tracker.updateFields(first.id, { priority: "low" });

    const outcome = await step.finish(startedTriage, {
      kind: "proposals",
      proposals: [
        TriageScenarios.proposal(first, { fieldWrites: { description: ACCEPTANCE_CRITERIA, priority: "high" }, labels: ["frontend"], rank: 1, ready: true }),
        TriageScenarios.proposal(second, { rank: 2 }),
      ],
    });

    assert.deepEqual(tracker.fieldUpdates.slice(1), [{ issueId: first.id, fields: { description: ACCEPTANCE_CRITERIA } }]);
    assert.deepEqual(tracker.addedLabels, [{ issueId: first.id, label: "frontend" }]);
    assert.deepEqual(tracker.issue(first.id), { ...first, description: ACCEPTANCE_CRITERIA, priority: "low", rank: 1, status: "Ready" });
    assert.deepEqual(tracker.issue(second.id), { ...second, rank: 2 });
    assert.deepEqual(
      outcome.triaged.map((issue) => issue.identifier),
      ["FAC-1", "FAC-2"],
    );
  });

  it("keeps Held and needs-owner Issues in Backlog while ranking them", async () => {
    const held: Issue = { ...TriageScenarios.backlogIssue("FAC-1"), held: true };
    const needsOwner: Issue = { ...TriageScenarios.backlogIssue("FAC-2"), needsOwner: true };
    const { tracker, step } = TriageScenarios.create([held, needsOwner]);

    await step.finish(TriageScenarios.startedTriage([held, needsOwner]), {
      kind: "proposals",
      proposals: [TriageScenarios.proposal(held, { rank: 1, ready: true }), TriageScenarios.proposal(needsOwner, { rank: 2, ready: true })],
    });

    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(
      [tracker.issue(held.id).rank, tracker.issue(needsOwner.id).rank],
      [1, 2],
    );
  });
});

describe("TriageStep.finish run comments", () => {
  it("posts one triage run comment on each Issue it touched, with what it wrote and the suggestions for the Owner", async () => {
    const ownerIssue: Issue = { ...TriageScenarios.backlogIssue("FAC-1"), description: "Visitors can post a kudos message." };
    const untouched = TriageScenarios.backlogIssue("FAC-2");
    const { tracker, step } = TriageScenarios.create([ownerIssue, untouched]);
    const startOutcome = await step.start();
    assert.ok(startOutcome.kind === "started");

    await step.finish(startOutcome.startedTriage, {
      kind: "proposals",
      proposals: [
        TriageScenarios.proposal(ownerIssue, {
          fieldWrites: { description: ACCEPTANCE_CRITERIA, priority: "high" },
          labels: ["frontend"],
          rank: 1,
          ready: true,
          suggestion: "Split moderation into its own Issue.",
        }),
        TriageScenarios.proposal(untouched, {}),
      ],
    });

    assert.deepEqual(
      tracker.comments.map((comment) => comment.issueId),
      [ownerIssue.id],
    );
    const body = tracker.comments[0]?.body ?? "";
    assert.deepEqual(RunComment.parse(body), { step: "triage", result: "succeeded", startedAt: STARTED_AT.toISOString(), endedAt: ENDED_AT.toISOString(), runLink: RUN_LINK });
    assert.ok(body.includes("Wrote the empty fields: priority."));
    assert.ok(body.includes("Added the labels: frontend."));
    assert.ok(body.includes("Set the rank to 1."));
    assert.ok(body.includes("Moved the Issue to Ready."));
    assert.ok(body.includes(`Suggestions for the Owner:\n\nSuggested description:\n\n${ACCEPTANCE_CRITERIA}\n\nSplit moderation into its own Issue.`));
  });
});
