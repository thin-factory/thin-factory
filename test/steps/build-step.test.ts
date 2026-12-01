import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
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
};

const DECISION_BRIEF = "## Why\n\nVisitors want to say thanks.\n";
const PULL_REQUEST_TITLE = "Let visitors leave kudos";
const STARTED_AT = new Date("2026-12-02T09:00:00.000Z");
const ENDED_AT = new Date("2026-12-02T09:20:00.000Z");
const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/42";
const STARTED_BUILD: StartedBuild = { issue: READY_ISSUE, branch: "factory/FAC-1", startedAt: STARTED_AT.toISOString() };
const BUNDLE_PATH = "/handoff/branch.bundle";
const PULL_REQUEST_REPORT: AgentBuildReport = { kind: "pull-request", branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, decisionBrief: DECISION_BRIEF };

class StepScenarios {
  static create(issues: readonly Issue[], now: Date) {
    const tracker = new FakeTracker(issues);
    const codeHost = new FakeCodeHost();
    const step = new BuildStep({ tracker, codeHost }, { runLink: RUN_LINK, now: () => now });
    return { tracker, codeHost, step };
  }

  static finishing() {
    return StepScenarios.create([{ ...READY_ISSUE, status: "Building" }], ENDED_AT);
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

  it("idles without a Ready Issue", async () => {
    const { tracker, step } = StepScenarios.create([{ ...READY_ISSUE, status: "Backlog" }], STARTED_AT);

    const outcome = await step.start();

    assert.deepEqual(outcome, { kind: "idle", reason: "no-ready-issue" });
    assert.deepEqual(tracker.statusChanges, []);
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

  it("rejects with the report when the Build failed", async () => {
    const { codeHost, step } = StepScenarios.finishing();

    await assert.rejects(step.finish(STARTED_BUILD, { kind: "failed", report: "The schema is missing." }, BUNDLE_PATH), /The schema is missing\./);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });

  it("rejects naming both branches when the report names another branch than the started Build", async () => {
    const { codeHost, step } = StepScenarios.finishing();
    const otherBranchReport = { ...PULL_REQUEST_REPORT, branch: "main" };

    await assert.rejects(step.finish(STARTED_BUILD, otherBranchReport, BUNDLE_PATH), /main.*factory\/FAC-1/s);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });
});
