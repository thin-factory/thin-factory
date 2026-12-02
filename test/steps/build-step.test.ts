import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CAPS, type Caps } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { RunRecord } from "../../src/domain/run-record.ts";
import type { PullRequest } from "../../src/ports/code-host.ts";
import type { AgentBuildReport } from "../../src/steps/build-agent.ts";
import { BuildStep, type StartedBuild } from "../../src/steps/build-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";

const READY_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Let visitors leave kudos",
  description: "Visitors can post a kudos message on a page.",
  status: "Ready",
  priority: "high",
  rank: 1,
  held: false,
  needsOwner: false,
  blockers: [],
};

const DECISION_BRIEF = "## Why\n\nVisitors want to say thanks.\n";
const PULL_REQUEST_TITLE = "Let visitors leave kudos";
const STARTED_AT = new Date("2026-12-02T09:00:00.000Z");
const ENDED_AT = new Date("2026-12-02T09:20:00.000Z");
const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/42";
const STARTED_BUILD: StartedBuild = { issue: READY_ISSUE, branch: "factory/FAC-1", startedAt: STARTED_AT.toISOString(), issueComments: [], from: "ready" };
const BUNDLE_PATH = "/handoff/branch.bundle";
const PULL_REQUEST_REPORT: AgentBuildReport = { kind: "pull-request", branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, decisionBrief: DECISION_BRIEF };
const OPEN_PULL_REQUEST_OF_FAC_2: PullRequest = {
  number: 3,
  url: "https://code-host.test/pull/3",
  branch: "factory/FAC-2",
  headSha: "head-sha-3",
  body: DECISION_BRIEF,
  state: "open",
  fromFork: false,
};
const OPEN_PULL_REQUEST_OF_FAC_1: PullRequest = { ...OPEN_PULL_REQUEST_OF_FAC_2, number: 2, url: "https://code-host.test/pull/2", branch: "factory/FAC-1" };
const FIX_PULL_REQUEST = { number: OPEN_PULL_REQUEST_OF_FAC_1.number, url: OPEN_PULL_REQUEST_OF_FAC_1.url };
const FIX_BUILD: StartedBuild = {
  ...STARTED_BUILD,
  from: "gate",
  pullRequest: FIX_PULL_REQUEST,
  gateReport: "The PR description has no before and after.",
};
const SUGGESTED_SPLIT = "1. Store kudos.\n2. Show kudos on the page.";
const FAILED_REPORT = { kind: "failed", report: "The schema is missing." } as const;
const FAILED_RUN_RECORD = {
  step: "build",
  result: "failed",
  startedAt: STARTED_AT.toISOString(),
  endedAt: ENDED_AT.toISOString(),
  runLink: RUN_LINK,
  from: "ready",
};

function gateRecord(result: "succeeded" | "failed", endedAt: string, report?: string): RunRecord {
  const record: RunRecord = { step: "gate", result, startedAt: endedAt, endedAt, headSha: "head-sha-3" };
  if (report === undefined) return record;
  return { ...record, report };
}

class StepScenarios {
  static create(issues: readonly Issue[], now: Date, caps: Caps = DEFAULT_CAPS) {
    const tracker = new FakeTracker(issues);
    const codeHost = new FakeCodeHost();
    const step = new BuildStep({ tracker, codeHost }, { runLink: RUN_LINK, now: () => now, caps });
    return { tracker, codeHost, step };
  }

  static async assertIdles(tracker: FakeTracker, step: BuildStep, reason: string): Promise<void> {
    const outcome = await step.start();

    assert.deepEqual(outcome, { kind: "idle", reason });
    assert.deepEqual(tracker.statusChanges, []);
  }

  static finishing() {
    return StepScenarios.create([{ ...READY_ISSUE, status: "Building" }], ENDED_AT);
  }

  static finishingFix() {
    const scenario = StepScenarios.finishing();
    scenario.codeHost.addPullRequest(OPEN_PULL_REQUEST_OF_FAC_1);
    return scenario;
  }
}

describe("BuildStep.start", () => {
  it("moves the top Ready Issue to Building and returns the started Build", async () => {
    const lowerIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2", priority: "low" };
    const { tracker, step } = StepScenarios.create([lowerIssue, READY_ISSUE], STARTED_AT);

    const outcome = await step.start();

    assert.deepEqual(tracker.statusChanges, [{ issueId: READY_ISSUE.id, status: "Building" }]);
    assert.deepEqual(outcome, { kind: "started", startedBuild: STARTED_BUILD });
  });

  it("puts the Issue's comments into the started Build, oldest first, leaving out run comments", async () => {
    const { tracker, step } = StepScenarios.create([READY_ISSUE], STARTED_AT);
    const ownerNote = { body: "Keep the kudos short.", createdAt: "2026-12-02T08:00:00.000Z" };
    const earlierOwnerNote = { body: "Kudos are public.", createdAt: "2026-12-01T08:00:00.000Z" };
    await tracker.comment(READY_ISSUE.id, RunComment.format(gateRecord("failed", "2026-12-02T07:00:00.000Z", "No before and after.")));
    tracker.addHumanComment(READY_ISSUE.id, ownerNote);
    tracker.addHumanComment(READY_ISSUE.id, earlierOwnerNote);
    tracker.addHumanComment("issue-2", { body: "Another Issue's note.", createdAt: "2026-12-02T08:30:00.000Z" });

    const outcome = await step.start();

    assert.deepEqual(outcome, { kind: "started", startedBuild: { ...STARTED_BUILD, issueComments: [earlierOwnerNote, ownerNote] } });
  });

  it("moves a Ready Issue with an open PR to Building before a higher-priority one without", async () => {
    const fixIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2", priority: "low" };
    const { tracker, codeHost, step } = StepScenarios.create([READY_ISSUE, fixIssue], STARTED_AT);
    codeHost.addPullRequest(OPEN_PULL_REQUEST_OF_FAC_2);

    await step.start();

    assert.deepEqual(tracker.statusChanges, [{ issueId: fixIssue.id, status: "Building" }]);
  });

  it("starts a fix Build of a Ready Issue with an open PR, with the PR and the Issue's Gate failure reports since its last pass", async () => {
    const fixIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2" };
    const { tracker, codeHost, step } = StepScenarios.create([fixIssue], STARTED_AT);
    codeHost.addPullRequest(OPEN_PULL_REQUEST_OF_FAC_2);
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("succeeded", "2026-12-02T06:00:00.000Z")));
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("failed", "2026-12-02T07:00:00.000Z", "No before and after.")));
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("failed", "2026-12-02T08:00:00.000Z", "No way to check it in a minute.")));
    await tracker.comment(READY_ISSUE.id, RunComment.format(gateRecord("failed", "2026-12-02T08:30:00.000Z", "Another Issue's report.")));

    const outcome = await step.start();

    assert.deepEqual(outcome, {
      kind: "started",
      startedBuild: {
        issue: fixIssue,
        branch: "factory/FAC-2",
        startedAt: STARTED_AT.toISOString(),
        issueComments: [],
        from: "gate",
        pullRequest: { number: OPEN_PULL_REQUEST_OF_FAC_2.number, url: OPEN_PULL_REQUEST_OF_FAC_2.url },
        gateReport: "No before and after.\n\nNo way to check it in a minute.",
      },
    });
  });

  it("gives a fix Build only the Gate failure reports since the Issue's latest succeeded Build, such as a failed Gate followed by a conflict with main", async () => {
    const fixIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2" };
    const { tracker, codeHost, step } = StepScenarios.create([fixIssue], STARTED_AT);
    codeHost.addPullRequest(OPEN_PULL_REQUEST_OF_FAC_2);
    const earlierBuild: RunRecord = { step: "build", result: "succeeded", startedAt: "2026-12-02T05:00:00.000Z", endedAt: "2026-12-02T05:00:00.000Z", from: "ready" };
    const latestBuild: RunRecord = { step: "build", result: "succeeded", startedAt: "2026-12-02T07:30:00.000Z", endedAt: "2026-12-02T07:30:00.000Z", from: "gate" };
    await tracker.comment(fixIssue.id, RunComment.format(earlierBuild));
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("failed", "2026-12-02T07:00:00.000Z", "Fixed by the latest Build.")));
    await tracker.comment(fixIssue.id, RunComment.format(latestBuild));
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("failed", "2026-12-02T08:00:00.000Z", "No way to check it in a minute.")));
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("failed", "2026-12-02T09:00:00.000Z", "PR #3 conflicts with the default branch.")));

    const outcome = await step.start();

    assert.equal(outcome.kind, "started");
    const { startedBuild } = outcome;
    assert.equal(startedBuild.from, "gate");
    assert.equal(startedBuild.gateReport, "No way to check it in a minute.\n\nPR #3 conflicts with the default branch.");
  });

  it("keeps giving a fix Build the Gate failure report a failed fix Build left open", async () => {
    const fixIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2" };
    const { tracker, codeHost, step } = StepScenarios.create([fixIssue], STARTED_AT);
    codeHost.addPullRequest(OPEN_PULL_REQUEST_OF_FAC_2);
    const freshBuild: RunRecord = { step: "build", result: "succeeded", startedAt: "2026-12-02T05:00:00.000Z", endedAt: "2026-12-02T05:00:00.000Z", from: "ready" };
    const failedFixBuild: RunRecord = { step: "build", result: "failed", startedAt: "2026-12-02T07:00:00.000Z", endedAt: "2026-12-02T07:30:00.000Z", from: "gate", report: "Pushing the fix to PR #3 failed." };
    await tracker.comment(fixIssue.id, RunComment.format(freshBuild));
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("failed", "2026-12-02T06:00:00.000Z", "Add tests.")));
    await tracker.comment(fixIssue.id, RunComment.format(failedFixBuild));

    const outcome = await step.start();

    assert.equal(outcome.kind, "started");
    const { startedBuild } = outcome;
    assert.equal(startedBuild.from, "gate");
    assert.equal(startedBuild.gateReport, "Add tests.");
  });

  it("starts a fix Build saying no open Gate failure is recorded when the Issue has none", async () => {
    const fixIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2" };
    const { codeHost, step } = StepScenarios.create([fixIssue], STARTED_AT);
    codeHost.addPullRequest(OPEN_PULL_REQUEST_OF_FAC_2);

    const outcome = await step.start();

    assert.equal(outcome.kind, "started");
    const { startedBuild } = outcome;
    assert.equal(startedBuild.from, "gate");
    assert.match(startedBuild.gateReport, /No open Gate failure is recorded for PR #3/);
  });

  it("starts a fix Build saying no open Gate failure is recorded when a later Gate pass superseded the last failure", async () => {
    const fixIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2" };
    const { tracker, codeHost, step } = StepScenarios.create([fixIssue], STARTED_AT);
    codeHost.addPullRequest(OPEN_PULL_REQUEST_OF_FAC_2);
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("failed", "2026-12-02T08:00:00.000Z", "No way to check it in a minute.")));
    await tracker.comment(fixIssue.id, RunComment.format(gateRecord("succeeded", "2026-12-02T08:10:00.000Z")));

    const outcome = await step.start();

    assert.equal(outcome.kind, "started");
    const { startedBuild } = outcome;
    assert.equal(startedBuild.from, "gate");
    assert.match(startedBuild.gateReport, /No open Gate failure is recorded for PR #3/);
  });

  it("leaves the Issue in Ready when reading its Gate report fails", async () => {
    const fixIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2" };
    const { tracker, codeHost, step } = StepScenarios.create([fixIssue], STARTED_AT);
    codeHost.addPullRequest(OPEN_PULL_REQUEST_OF_FAC_2);
    const listRunRecords = tracker.listRunRecords.bind(tracker);
    tracker.listRunRecords = (query) => {
      if (query.issueId !== undefined) return Promise.reject(new Error("Linear answered 503"));
      return listRunRecords(query);
    };

    await assert.rejects(step.start(), /Linear answered 503/);
    assert.deepEqual(tracker.statusChanges, []);
  });

  it("idles without a Ready Issue", async () => {
    const { tracker, step } = StepScenarios.create([{ ...READY_ISSUE, status: "Backlog" }], STARTED_AT);

    const outcome = await step.start();

    assert.deepEqual(outcome, { kind: "idle", reason: "no-ready-issue" });
    assert.deepEqual(tracker.statusChanges, []);
  });

  it("idles when every Ready Issue is Held", async () => {
    const { tracker, step } = StepScenarios.create([{ ...READY_ISSUE, held: true }], STARTED_AT);

    await StepScenarios.assertIdles(tracker, step, "no-ready-issue");
  });

  it("idles when every Ready Issue is Blocked", async () => {
    const blockedIssue: Issue = { ...READY_ISSUE, blockers: [{ id: "issue-0", status: "In Review" }] };
    const { tracker, step } = StepScenarios.create([blockedIssue], STARTED_AT);

    await StepScenarios.assertIdles(tracker, step, "no-ready-issue");
  });
});

describe("BuildStep.start at a cap", () => {
  const buildingIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2", status: "Building" };
  const inReviewIssues: Issue[] = ["FAC-3", "FAC-4", "FAC-5"].map((identifier) => ({ ...READY_ISSUE, id: identifier, identifier, status: "In Review" }));

  it("idles while Building is at its cap", async () => {
    const { tracker, step } = StepScenarios.create([READY_ISSUE, buildingIssue], STARTED_AT);

    await StepScenarios.assertIdles(tracker, step, "building");
  });

  it("idles while In Review is at its cap", async () => {
    const { tracker, step } = StepScenarios.create([READY_ISSUE, ...inReviewIssues], STARTED_AT);

    await StepScenarios.assertIdles(tracker, step, "in-review");
  });

  it("idles once the Builds started since UTC midnight reach the daily cap", async () => {
    const { tracker, step } = StepScenarios.create([READY_ISSUE, ...inReviewIssues.slice(0, 1)], STARTED_AT);
    const buildToday = { step: "build", result: "succeeded", startedAt: "2026-12-02T01:00:00.000Z", endedAt: "2026-12-02T01:30:00.000Z" } as const;
    await Promise.all([1, 2, 3].map(() => tracker.comment("FAC-3", RunComment.format(buildToday))));

    await StepScenarios.assertIdles(tracker, step, "builds-today");
  });

  it("follows the configured caps", async () => {
    const { step } = StepScenarios.create([READY_ISSUE, buildingIssue], STARTED_AT, { ...DEFAULT_CAPS, maxBuilding: 2 });

    const outcome = await step.start();

    assert.equal(outcome.kind, "started");
  });
});

describe("BuildStep.finish", () => {
  it("opens a PR from the branch source with the Decision Brief as its body", async () => {
    const { codeHost, step } = StepScenarios.finishing();

    await step.finish(STARTED_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    assert.deepEqual(codeHost.openedPullRequests, [
      { branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, body: DECISION_BRIEF, branchSource: BUNDLE_PATH },
    ]);
  });

  it("links the PR, moves the Issue to In Review and returns the PR", async () => {
    const { tracker, step } = StepScenarios.finishing();

    const outcome = await step.finish(STARTED_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    const pullRequest = { number: 1, url: "https://code-host.test/pull/1" };
    assert.deepEqual(tracker.pullRequestLinks, [{ issueId: READY_ISSUE.id, pullRequest }]);
    assert.deepEqual(tracker.statusChanges, [{ issueId: READY_ISSUE.id, status: "In Review" }]);
    assert.deepEqual(outcome, { kind: "built", issue: READY_ISSUE, pullRequest });
  });

  it("posts one run comment from the Build's start to now", async () => {
    const { tracker, step } = StepScenarios.finishing();

    await step.finish(STARTED_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    assert.deepEqual(
      tracker.comments.map((comment) => RunComment.parse(comment.body)),
      [
        {
          step: "build",
          result: "succeeded",
          startedAt: STARTED_AT.toISOString(),
          endedAt: ENDED_AT.toISOString(),
          runLink: RUN_LINK,
          from: "ready",
        },
      ],
    );
  });

  it("returns a too-large Build's Issue to Backlog without opening a PR", async () => {
    const { tracker, codeHost, step } = StepScenarios.finishing();

    const outcome = await step.finish(STARTED_BUILD, { kind: "too-large", suggestedSplit: SUGGESTED_SPLIT }, BUNDLE_PATH);

    assert.deepEqual(outcome, { kind: "returned", issue: READY_ISSUE, reason: "too-large" });
    assert.deepEqual(tracker.statusChanges, [{ issueId: READY_ISSUE.id, status: "Backlog" }]);
    assert.deepEqual(tracker.addedLabels, []);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });

  it("posts the suggested split of a too-large Build in a failed run comment", async () => {
    const { tracker, step } = StepScenarios.finishing();

    await step.finish(STARTED_BUILD, { kind: "too-large", suggestedSplit: SUGGESTED_SPLIT }, BUNDLE_PATH);

    const comment = tracker.comments[0];
    assert.ok(comment);
    assert.equal(tracker.comments.length, 1);
    assert.ok(comment.body.includes(SUGGESTED_SPLIT));
    assert.deepEqual(RunComment.parse(comment.body), FAILED_RUN_RECORD);
  });

  it("returns a failed Build's Issue to Backlog with needs-owner without opening a PR", async () => {
    const { tracker, codeHost, step } = StepScenarios.finishing();

    const outcome = await step.finish(STARTED_BUILD, FAILED_REPORT, BUNDLE_PATH);

    assert.deepEqual(outcome, { kind: "returned", issue: READY_ISSUE, reason: "failed" });
    assert.deepEqual(tracker.statusChanges, [{ issueId: READY_ISSUE.id, status: "Backlog" }]);
    assert.deepEqual(tracker.addedLabels, [{ issueId: READY_ISSUE.id, label: "needs-owner" }]);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });

  it("posts a failed Build's report in a failed run comment", async () => {
    const { tracker, step } = StepScenarios.finishing();

    await step.finish(STARTED_BUILD, FAILED_REPORT, BUNDLE_PATH);

    const comment = tracker.comments[0];
    assert.ok(comment);
    assert.equal(tracker.comments.length, 1);
    assert.ok(comment.body.includes(FAILED_REPORT.report));
    assert.deepEqual(RunComment.parse(comment.body), FAILED_RUN_RECORD);
  });

  it("returns a Build whose PR the code host refuses as failed, naming the error", async () => {
    const tracker = new FakeTracker([{ ...READY_ISSUE, status: "Building" }]);
    const refusingCodeHost = new FakeCodeHost();
    refusingCodeHost.openPullRequest = () => Promise.reject(new Error("Pushing factory/FAC-1 failed: refusing to allow a token to update workflow"));
    const step = new BuildStep({ tracker, codeHost: refusingCodeHost }, { runLink: RUN_LINK, now: () => ENDED_AT, caps: DEFAULT_CAPS });

    const outcome = await step.finish(STARTED_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    assert.deepEqual(outcome, { kind: "returned", issue: READY_ISSUE, reason: "failed" });
    assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
    assert.deepEqual(tracker.addedLabels, [{ issueId: READY_ISSUE.id, label: "needs-owner" }]);
    assert.deepEqual(tracker.pullRequestLinks, []);
    const comment = tracker.comments[0];
    assert.ok(comment);
    assert.match(comment.body, /refusing to allow a token to update workflow/);
    assert.deepEqual(RunComment.parse(comment.body), FAILED_RUN_RECORD);
  });

  it("returns a Build that reported another branch than the started Build as failed, naming both", async () => {
    const { tracker, codeHost, step } = StepScenarios.finishing();
    const otherBranchReport = { ...PULL_REQUEST_REPORT, branch: "main" };

    const outcome = await step.finish(STARTED_BUILD, otherBranchReport, BUNDLE_PATH);

    assert.deepEqual(outcome, { kind: "returned", issue: READY_ISSUE, reason: "failed" });
    assert.deepEqual(tracker.addedLabels, [{ issueId: READY_ISSUE.id, label: "needs-owner" }]);
    assert.match(tracker.comments[0]?.body ?? "", /main.*factory\/FAC-1/s);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });
});

describe("BuildStep.finish of a fix Build", () => {
  it("pushes the fix to the PR's branch and replaces the PR's title and description, opening no PR", async () => {
    const { codeHost, step } = StepScenarios.finishingFix();

    await step.finish(FIX_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    assert.deepEqual(codeHost.pushedBranches, [{ branch: "factory/FAC-1", branchSource: BUNDLE_PATH }]);
    assert.deepEqual(codeHost.updatedPullRequests, [{ pullRequestNumber: 2, title: PULL_REQUEST_TITLE, body: DECISION_BRIEF }]);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });

  it("returns the Issue to In Review with a run comment from the Gate, linking the PR again in case an earlier Build could not", async () => {
    const { tracker, step } = StepScenarios.finishingFix();

    const outcome = await step.finish(FIX_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    assert.deepEqual(outcome, { kind: "built", issue: READY_ISSUE, pullRequest: FIX_PULL_REQUEST });
    assert.deepEqual(tracker.statusChanges, [{ issueId: READY_ISSUE.id, status: "In Review" }]);
    assert.deepEqual(tracker.pullRequestLinks, [{ issueId: READY_ISSUE.id, pullRequest: FIX_PULL_REQUEST }]);
    assert.deepEqual(
      tracker.comments.map((comment) => RunComment.parse(comment.body)),
      [{ step: "build", result: "succeeded", startedAt: STARTED_AT.toISOString(), endedAt: ENDED_AT.toISOString(), runLink: RUN_LINK, from: "gate" }],
    );
  });

  it("returns a fix Build that reported another branch as failed without pushing", async () => {
    const { tracker, codeHost, step } = StepScenarios.finishingFix();

    const outcome = await step.finish(FIX_BUILD, { ...PULL_REQUEST_REPORT, branch: "main" }, BUNDLE_PATH);

    assert.deepEqual(outcome, { kind: "returned", issue: READY_ISSUE, reason: "failed" });
    assert.deepEqual(tracker.addedLabels, [{ issueId: READY_ISSUE.id, label: "needs-owner" }]);
    assert.deepEqual(RunComment.parse(tracker.comments[0]?.body ?? ""), { ...FAILED_RUN_RECORD, from: "gate" });
    assert.deepEqual(codeHost.pushedBranches, []);
  });

  it("returns a fix Build whose push the code host refuses as failed, naming the error", async () => {
    const { tracker, codeHost, step } = StepScenarios.finishingFix();
    codeHost.pushPullRequestBranch = () => Promise.reject(new Error("Pushing factory/FAC-1 failed: ! [rejected] (non-fast-forward)"));

    const outcome = await step.finish(FIX_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    assert.deepEqual(outcome, { kind: "returned", issue: READY_ISSUE, reason: "failed" });
    assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
    assert.match(tracker.comments[0]?.body ?? "", /non-fast-forward/);
    assert.deepEqual(codeHost.updatedPullRequests, []);
  });
});
