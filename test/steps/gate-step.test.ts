import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { PullRequest } from "../../src/ports/code-host.ts";
import { GateStep, type GateEnvironment, type StartedGate } from "../../src/steps/gate-step.ts";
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

class GateScenarios {
  static create(pullRequest: PullRequest = PULL_REQUEST, issue: Issue = IN_REVIEW_ISSUE) {
    return GateScenarios.withEnvironment(pullRequest, issue, { runLink: RUN_LINK, now: () => STARTED_AT, caps: DEFAULT_CAPS, ciWorkflow: CI_WORKFLOW });
  }

  static withoutCiWorkflow() {
    return GateScenarios.withEnvironment(PULL_REQUEST, IN_REVIEW_ISSUE, { runLink: RUN_LINK, now: () => STARTED_AT, caps: DEFAULT_CAPS });
  }

  private static withEnvironment(pullRequest: PullRequest, issue: Issue, environment: GateEnvironment) {
    const tracker = new FakeTracker([issue]);
    const codeHost = new FakeCodeHost();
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
