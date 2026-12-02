import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { RunRecord } from "../../src/domain/run-record.ts";
import type { PullRequest } from "../../src/ports/code-host.ts";
import { GateStep, type GateEnvironment, type GateFinishOutcome, type GateStartOutcome, type StartedGate } from "../../src/steps/gate-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";

const IN_REVIEW_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Let visitors leave kudos",
  description: "Visitors can post a kudos message on a page.",
  status: "In Review",
  priority: "high",
  rank: 1,
  held: false,
  needsOwner: false,
  blockers: [],
};

const STARTED_AT = new Date("2026-12-02T10:00:00.000Z");
const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/43";
const HEAD_SHA = "head-sha-1";
const PULL_REQUEST: PullRequest = {
  number: 7,
  url: "https://code-host.test/pull/7",
  branch: "factory/FAC-1",
  headSha: HEAD_SHA,
  body: "## Why\n\nVisitors want to say thanks.\n",
  state: "open",
  fromFork: false,
};
const STARTED_GATE: StartedGate = {
  issue: IN_REVIEW_ISSUE,
  pullRequestNumber: PULL_REQUEST.number,
  headSha: HEAD_SHA,
  pullRequestBody: PULL_REQUEST.body,
  startedAt: STARTED_AT.toISOString(),
};

const CI_WORKFLOW = "CI";

const FIRST_ROUND_REPORT = "The CI workflow CI failed on head-sha-1.";
const SECOND_ROUND_REPORT = "The PR description has no acceptance criteria.";

interface GateScenario {
  readonly tracker: FakeTracker;
  readonly codeHost: FakeCodeHost;
  readonly step: GateStep;
}

class StatusRejectingTracker extends FakeTracker {
  override setStatus(): Promise<void> {
    return Promise.reject(new Error("The Tracker is unavailable."));
  }
}

class CloseRejectingCodeHost extends FakeCodeHost {
  override closePullRequest(): Promise<void> {
    return Promise.reject(new Error("The Code Host is unavailable."));
  }
}

class GateScenarios {
  static create(pullRequest: PullRequest = PULL_REQUEST, issue: Issue = IN_REVIEW_ISSUE): GateScenario {
    return GateScenarios.withFakes(new FakeTracker([issue]), new FakeCodeHost(), pullRequest);
  }

  static withFakes(tracker: FakeTracker, codeHost: FakeCodeHost, pullRequest: PullRequest = PULL_REQUEST): GateScenario {
    return GateScenarios.withEnvironment({ tracker, codeHost }, pullRequest, { runLink: RUN_LINK, now: () => STARTED_AT, caps: DEFAULT_CAPS, ciWorkflow: CI_WORKFLOW });
  }

  static withoutCiWorkflow() {
    const fakes = { tracker: new FakeTracker([IN_REVIEW_ISSUE]), codeHost: new FakeCodeHost() };
    return GateScenarios.withEnvironment(fakes, PULL_REQUEST, { runLink: RUN_LINK, now: () => STARTED_AT, caps: DEFAULT_CAPS });
  }

  static async afterFailedRoundsOnTheSameHead(reports: readonly string[], scenario: GateScenario = GateScenarios.create()): Promise<GateScenario> {
    await GateScenarios.record(scenario.tracker, { step: "build", result: "succeeded", startedAt: "2026-12-02T06:00:00.000Z", endedAt: "2026-12-02T06:30:00.000Z", from: "ready" });
    for (const [index, report] of reports.entries()) {
      const failedAt = `2026-12-02T0${String(index + 7)}:00:00.000Z`;
      await GateScenarios.record(scenario.tracker, { step: "gate", result: "failed", startedAt: failedAt, endedAt: failedAt, headSha: HEAD_SHA, report });
      const fixedAt = `2026-12-02T0${String(index + 7)}:30:00.000Z`;
      await GateScenarios.record(scenario.tracker, { step: "build", result: "succeeded", startedAt: fixedAt, endedAt: fixedAt, from: "gate" });
    }
    return scenario;
  }

  static assertEscalated(scenario: GateScenario, lastReport: string, outcome: GateStartOutcome | GateFinishOutcome): void {
    const { tracker, codeHost } = scenario;
    assert.deepEqual(codeHost.closedPullRequests, [PULL_REQUEST.number]);
    assert.deepEqual(tracker.addedLabels, [{ issueId: IN_REVIEW_ISSUE.id, label: "needs-owner" }]);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Backlog" }]);
    const escalation = tracker.comments.at(-1);
    assert.ok(escalation);
    assert.match(escalation.body, new RegExp(`${FIRST_ROUND_REPORT}[\\s\\S]*${SECOND_ROUND_REPORT}[\\s\\S]*${lastReport}`));
    assert.deepEqual(RunComment.parse(escalation.body), {
      step: "gate",
      result: "failed",
      startedAt: STARTED_AT.toISOString(),
      endedAt: STARTED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: HEAD_SHA,
      report: lastReport,
    });
    assert.ok("report" in outcome);
    assert.ok(escalation.body.includes(outcome.report));
    assert.equal(outcome.kind, "escalated");
  }

  private static async record(tracker: FakeTracker, record: RunRecord): Promise<void> {
    await tracker.comment(IN_REVIEW_ISSUE.id, RunComment.format(record));
  }

  private static withEnvironment(fakes: { readonly tracker: FakeTracker; readonly codeHost: FakeCodeHost }, pullRequest: PullRequest, environment: GateEnvironment): GateScenario {
    const { tracker, codeHost } = fakes;
    codeHost.addPullRequest(pullRequest);
    const step = new GateStep({ tracker, codeHost }, environment);
    return { tracker, codeHost, step };
  }
}

describe("GateStep.start", () => {
  it("starts the Gate of the PR's Issue at its head SHA once its checks passed, without a Status change", async () => {
    const { tracker, codeHost, step } = GateScenarios.create();
    codeHost.setChecks(HEAD_SHA, { state: "passed", summary: "All 2 checks passed." });

    const outcome = await step.start(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "started", startedGate: STARTED_GATE });
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("starts the Gate without reading checks when the Project has no CI workflow", async () => {
    const { codeHost, step } = GateScenarios.withoutCiWorkflow();

    const outcome = await step.start(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "started", startedGate: STARTED_GATE });
    assert.deepEqual(codeHost.checkReads, []);
  });

  it("fails the Gate on failed CI checks, returning the Issue to Ready with a failed run record of the head SHA and the check summary", async () => {
    const { tracker, codeHost, step } = GateScenarios.create();
    const checkSummary = "The CI workflow CI failed on head-sha-1 with failure: https://ci.test/runs/101";
    codeHost.setChecks(HEAD_SHA, { state: "failed", summary: checkSummary });

    const outcome = await step.start(PULL_REQUEST.number);

    assert.deepEqual(codeHost.checkReads, [{ headSha: HEAD_SHA, ciWorkflow: CI_WORKFLOW }]);
    assert.deepEqual(outcome, { kind: "failed", issue: IN_REVIEW_ISSUE, report: checkSummary });
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Ready" }]);
    assert.equal(tracker.comments.length, 1);
    const comment = tracker.comments[0];
    assert.ok(comment);
    assert.match(comment.body, /PR #7/);
    assert.ok(comment.body.includes(checkSummary));
    assert.deepEqual(RunComment.parse(comment.body), {
      step: "gate",
      result: "failed",
      startedAt: STARTED_AT.toISOString(),
      endedAt: STARTED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: HEAD_SHA,
      report: checkSummary,
    });
  });

  const ignoredPullRequests = [
    { reason: "owner-pull-request", pullRequest: { ...PULL_REQUEST, branch: "kudos-copy" } },
    { reason: "fork-pull-request", pullRequest: { ...PULL_REQUEST, fromFork: true } },
    { reason: "pull-request-closed", pullRequest: { ...PULL_REQUEST, state: "merged" } },
    { reason: "pull-request-closed", pullRequest: { ...PULL_REQUEST, state: "closed" } },
  ] as const;

  for (const { reason, pullRequest } of ignoredPullRequests) {
    it(`ignores a PR on ${pullRequest.branch}, ${pullRequest.state}${pullRequest.fromFork ? " from a fork" : ""}, as ${reason}`, async () => {
      const { tracker, codeHost, step } = GateScenarios.create(pullRequest);
      codeHost.setChecks(HEAD_SHA, { state: "failed", summary: "The CI workflow CI failed." });

      const outcome = await step.start(PULL_REQUEST.number);

      assert.deepEqual(outcome, { kind: "ignored", reason });
      assert.deepEqual(tracker.statusChanges, []);
      assert.deepEqual(tracker.comments, []);
    });
  }

  for (const status of ["Ready", "Building", "Done", "Canceled"] as const) {
    it(`ignores a PR whose Issue is ${status} instead of In Review`, async () => {
      const { tracker, codeHost, step } = GateScenarios.create(PULL_REQUEST, { ...IN_REVIEW_ISSUE, status });
      codeHost.setChecks(HEAD_SHA, { state: "failed", summary: "The CI workflow CI failed." });

      const outcome = await step.start(PULL_REQUEST.number);

      assert.deepEqual(outcome, { kind: "ignored", reason: "issue-not-in-review" });
      assert.deepEqual(tracker.statusChanges, []);
      assert.deepEqual(tracker.comments, []);
    });
  }

  it("records one failure when the Gate starts twice on the same failed head SHA", async () => {
    const { tracker, codeHost, step } = GateScenarios.create();
    codeHost.setChecks(HEAD_SHA, { state: "failed", summary: "The CI workflow CI failed." });

    await step.start(PULL_REQUEST.number);
    const secondOutcome = await step.start(PULL_REQUEST.number);

    assert.deepEqual(secondOutcome, { kind: "ignored", reason: "issue-not-in-review" });
    assert.equal(tracker.comments.length, 1);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Ready" }]);
  });

  it("escalates the third failed Gate round from CI to the Owner, even when the fix Builds left the head unchanged: closes the PR, adds needs-owner, returns the Issue to Backlog and posts every round's report", async () => {
    const scenario = await GateScenarios.afterFailedRoundsOnTheSameHead([FIRST_ROUND_REPORT, SECOND_ROUND_REPORT]);
    const checkSummary = "The CI workflow CI failed on head-sha-1 again.";
    scenario.codeHost.setChecks(HEAD_SHA, { state: "failed", summary: checkSummary });

    const outcome = await scenario.step.start(PULL_REQUEST.number);

    GateScenarios.assertEscalated(scenario, checkSummary, outcome);
  });

  it("leaves the PR open when a Tracker write fails while escalating", async () => {
    const fakes = GateScenarios.withFakes(new StatusRejectingTracker([IN_REVIEW_ISSUE]), new FakeCodeHost());
    const scenario = await GateScenarios.afterFailedRoundsOnTheSameHead([FIRST_ROUND_REPORT, SECOND_ROUND_REPORT], fakes);
    scenario.codeHost.setChecks(HEAD_SHA, { state: "failed", summary: "The CI workflow CI failed." });

    await assert.rejects(scenario.step.start(PULL_REQUEST.number), /Tracker is unavailable/);

    assert.deepEqual(scenario.codeHost.closedPullRequests, []);
    assert.equal((await scenario.codeHost.readPullRequest(PULL_REQUEST.number)).state, "open");
  });

  it("leaves the Issue in Backlog with needs-owner and every round's report when closing the PR fails while escalating", async () => {
    const fakes = GateScenarios.withFakes(new FakeTracker([IN_REVIEW_ISSUE]), new CloseRejectingCodeHost());
    const scenario = await GateScenarios.afterFailedRoundsOnTheSameHead([FIRST_ROUND_REPORT, SECOND_ROUND_REPORT], fakes);
    const checkSummary = "The CI workflow CI failed on head-sha-1 again.";
    scenario.codeHost.setChecks(HEAD_SHA, { state: "failed", summary: checkSummary });

    await assert.rejects(scenario.step.start(PULL_REQUEST.number), /Code Host is unavailable/);

    assert.deepEqual(scenario.tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Backlog" }]);
    assert.deepEqual(scenario.tracker.addedLabels, [{ issueId: IN_REVIEW_ISSUE.id, label: "needs-owner" }]);
    const escalation = scenario.tracker.comments.at(-1);
    assert.ok(escalation);
    for (const report of [FIRST_ROUND_REPORT, SECOND_ROUND_REPORT, checkSummary]) assert.ok(escalation.body.includes(report));
  });

  it("returns the Issue to Ready on the second failed Gate round", async () => {
    const scenario = await GateScenarios.afterFailedRoundsOnTheSameHead([FIRST_ROUND_REPORT]);
    scenario.codeHost.setChecks(HEAD_SHA, { state: "failed", summary: "The CI workflow CI failed." });

    const outcome = await scenario.step.start(PULL_REQUEST.number);

    assert.equal(outcome.kind, "failed");
    assert.deepEqual(scenario.tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Ready" }]);
    assert.deepEqual(scenario.codeHost.closedPullRequests, []);
    assert.deepEqual(scenario.tracker.addedLabels, []);
  });

  it("ignores a PR whose CI checks are still pending", async () => {
    const { tracker, codeHost, step } = GateScenarios.create();
    codeHost.setChecks(HEAD_SHA, { state: "pending", summary: "The CI workflow CI is still running on head-sha-1." });

    const outcome = await step.start(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "ignored", reason: "checks-pending" });
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("rejects a PR whose branch names no Issue in the Tracker, naming the identifier and the PR", async () => {
    const { step } = GateScenarios.create({ ...PULL_REQUEST, branch: "factory/FAC-404" });

    await assert.rejects(step.start(PULL_REQUEST.number), /FAC-404.*#7/);
  });
});

describe("GateStep.finish", () => {
  it("passes the Gate on a pass verdict with a succeeded run record of the head SHA, leaving the Issue In Review", async () => {
    const { tracker, step } = GateScenarios.create();

    const outcome = await step.finish(STARTED_GATE, { verdict: "pass" });

    assert.deepEqual(outcome, { kind: "passed", issue: IN_REVIEW_ISSUE });
    assert.deepEqual(tracker.statusChanges, []);
    assert.equal(tracker.comments.length, 1);
    const comment = tracker.comments[0];
    assert.ok(comment);
    assert.match(comment.body, /PR #7/);
    assert.deepEqual(RunComment.parse(comment.body), {
      step: "gate",
      result: "succeeded",
      startedAt: STARTED_AT.toISOString(),
      endedAt: STARTED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: HEAD_SHA,
    });
  });

  it("fails the Gate on a fail verdict, returning the Issue to Ready with a failed run record of the head SHA and the report", async () => {
    const { tracker, step } = GateScenarios.create();
    const report = "The PR description has no before and after.";

    const outcome = await step.finish(STARTED_GATE, { verdict: "fail", report });

    assert.deepEqual(outcome, { kind: "failed", issue: IN_REVIEW_ISSUE, report });
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Ready" }]);
    assert.equal(tracker.comments.length, 1);
    const comment = tracker.comments[0];
    assert.ok(comment);
    assert.ok(comment.body.includes(report));
    assert.deepEqual(RunComment.parse(comment.body), {
      step: "gate",
      result: "failed",
      startedAt: STARTED_AT.toISOString(),
      endedAt: STARTED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: HEAD_SHA,
      report,
    });
  });

  it("escalates the third failed Gate round from the Reviewability Check to the Owner the same way", async () => {
    const scenario = await GateScenarios.afterFailedRoundsOnTheSameHead([FIRST_ROUND_REPORT, SECOND_ROUND_REPORT]);
    const report = "The PR description still has no before and after.";

    const outcome = await scenario.step.finish(STARTED_GATE, { verdict: "fail", report });

    GateScenarios.assertEscalated(scenario, report, outcome);
  });

  const staleGates = [
    { reason: "pull-request-closed", pullRequest: { ...PULL_REQUEST, state: "merged" }, issue: IN_REVIEW_ISSUE },
    { reason: "pull-request-closed", pullRequest: { ...PULL_REQUEST, state: "closed" }, issue: IN_REVIEW_ISSUE },
    { reason: "head-moved", pullRequest: { ...PULL_REQUEST, headSha: "head-sha-2" }, issue: IN_REVIEW_ISSUE },
    { reason: "issue-not-in-review", pullRequest: PULL_REQUEST, issue: { ...IN_REVIEW_ISSUE, status: "Building" } },
    { reason: "issue-not-in-review", pullRequest: PULL_REQUEST, issue: { ...IN_REVIEW_ISSUE, status: "Done" } },
  ] as const;

  for (const { reason, pullRequest, issue } of staleGates) {
    for (const result of [{ verdict: "pass" }, { verdict: "fail", report: "No before and after." }] as const) {
      it(`records nothing for a ${result.verdict} verdict once the PR is ${pullRequest.state} at ${pullRequest.headSha} and the Issue ${issue.status}`, async () => {
        const { tracker, step } = GateScenarios.create(pullRequest, issue);

        const outcome = await step.finish(STARTED_GATE, result);

        assert.deepEqual(outcome, { kind: "ignored", reason });
        assert.deepEqual(tracker.statusChanges, []);
        assert.deepEqual(tracker.comments, []);
      });
    }
  }
});
