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

class TeamLabelsTracker extends FakeTracker {
  private static readonly TEAM_LABELS: readonly string[] = ["frontend"];

  override async addLabels(issueId: string, labels: readonly string[]): Promise<string[]> {
    await super.addLabels(issueId, labels.filter((label) => TeamLabelsTracker.TEAM_LABELS.includes(label)));
    return labels.filter((label) => !TeamLabelsTracker.TEAM_LABELS.includes(label));
  }
}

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

describe("TriageStep.finish labels the team lacks", () => {
  it("skips a proposed label the team lacks, names it in the run comment and triages the other Issues", async () => {
    const issues = ["FAC-1", "FAC-2", "FAC-3"].map((identifier) => TriageScenarios.backlogIssue(identifier));
    const [first, second, third] = issues;
    assert.ok(first && second && third);
    const tracker = new TeamLabelsTracker(issues);
    const step = new TriageStep({ tracker, codeHost: new FakeCodeHost() }, { now: () => ENDED_AT, caps: DEFAULT_CAPS, priorities: PRIORITIES });

    const outcome = await step.finish(TriageScenarios.startedTriage(issues), {
      kind: "proposals",
      proposals: [
        TriageScenarios.proposal(first, { rank: 1 }),
        TriageScenarios.proposal(second, { labels: ["invented", "frontend"], rank: 2 }),
        TriageScenarios.proposal(third, { rank: 3, ready: true }),
      ],
    });

    assert.deepEqual(
      outcome.triaged.map((issue) => issue.identifier),
      ["FAC-1", "FAC-2", "FAC-3"],
    );
    assert.deepEqual(tracker.addedLabels, [{ issueId: second.id, label: "frontend" }]);
    assert.equal(tracker.issue(second.id).rank, 2);
    assert.equal(tracker.issue(third.id).status, "Ready");
    const secondComment = tracker.comments.find((comment) => comment.issueId === second.id)?.body ?? "";
    assert.ok(secondComment.includes("- Added the labels: frontend."));
    assert.ok(secondComment.includes("- Skipped the labels the team lacks: invented."));
  });
});

describe("TriageStep.finish dropped proposals", () => {
  it("drops proposals for Issues outside the started Triage and for Issues that left Backlog", async () => {
    const started = TriageScenarios.backlogIssue("FAC-1");
    const leftBacklog = TriageScenarios.backlogIssue("FAC-2");
    const addedLater = TriageScenarios.backlogIssue("FAC-3");
    const { tracker, step } = TriageScenarios.create([started, leftBacklog, addedLater]);
    const startedTriage = TriageScenarios.startedTriage([started, leftBacklog]);
    await tracker.setStatus(leftBacklog.id, "Ready");

    const outcome = await step.finish(startedTriage, {
      kind: "proposals",
      proposals: [
        TriageScenarios.proposal(started, { rank: 1 }),
        TriageScenarios.proposal(leftBacklog, { rank: 2, fieldWrites: { priority: "high" } }),
        TriageScenarios.proposal(addedLater, { rank: 3, ready: true }),
        { ...TriageScenarios.proposal(started, { rank: 4 }), issueId: "id-unknown" },
      ],
    });

    assert.deepEqual(
      outcome.triaged.map((issue) => issue.identifier),
      ["FAC-1"],
    );
    assert.deepEqual(
      [tracker.issue(started.id).rank, tracker.issue(leftBacklog.id).rank, tracker.issue(addedLater.id).rank],
      [1, leftBacklog.rank, addedLater.rank],
    );
    assert.deepEqual(tracker.fieldUpdates, []);
    assert.equal(tracker.issue(addedLater.id).status, "Backlog");
    assert.deepEqual(
      tracker.comments.map((comment) => comment.issueId),
      [started.id],
    );
  });

  it("applies only the first of several proposals for one Issue", async () => {
    const issue = TriageScenarios.backlogIssue("FAC-1");
    const { tracker, step } = TriageScenarios.create([issue]);

    await step.finish(TriageScenarios.startedTriage([issue]), {
      kind: "proposals",
      proposals: [TriageScenarios.proposal(issue, { rank: 1 }), TriageScenarios.proposal(issue, { rank: 2, ready: true })],
    });

    assert.equal(tracker.issue(issue.id).rank, 1);
    assert.equal(tracker.issue(issue.id).status, "Backlog");
    assert.equal(tracker.comments.length, 1);
  });
});

describe("TriageStep.finish failed Triage", () => {
  it("rejects a failed result with its report and writes nothing", async () => {
    const { tracker, step } = TriageScenarios.create([BACKLOG_ISSUE]);

    await assert.rejects(step.finish(TriageScenarios.startedTriage([BACKLOG_ISSUE]), { kind: "failed", report: "The Harness did not succeed." }), /The Triage failed, so nothing was written:\n\nThe Harness did not succeed\./);
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(tracker.fieldUpdates, []);
    assert.deepEqual(tracker.addedLabels, []);
    assert.deepEqual(tracker.comments, []);
    assert.deepEqual(tracker.issue(BACKLOG_ISSUE.id), BACKLOG_ISSUE);
  });
});
