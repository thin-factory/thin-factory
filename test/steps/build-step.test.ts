import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { HarnessResult } from "../../src/ports/harness.ts";
import { BuildStep } from "../../src/steps/build-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeHarness } from "../fakes/fake-harness.ts";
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

const BRIEF_PATH = "decision-brief.md";
const DECISION_BRIEF = "## Why\n\nVisitors want to say thanks.\n";
const PULL_REQUEST_TITLE = "Let visitors leave kudos";
const STARTED_AT = new Date("2026-12-02T09:00:00.000Z");
const ENDED_AT = new Date("2026-12-02T09:20:00.000Z");
const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/42";
const CHECK_COMMANDS = ["pnpm typecheck", "pnpm test"];

function harnessOutput(result: unknown): HarnessResult {
  return { succeeded: true, output: `Done.\n\n\`\`\`json\n${JSON.stringify(result)}\n\`\`\`\n` };
}

async function buildScenario(issues: readonly Issue[], harnessResults: readonly HarnessResult[]) {
  const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-build-step-"));
  await writeFile(path.join(projectDirectory, BRIEF_PATH), DECISION_BRIEF);
  const tracker = new FakeTracker(issues);
  const codeHost = new FakeCodeHost();
  const harness = new FakeHarness(harnessResults);
  const clockReadings = [STARTED_AT, ENDED_AT];
  const now = () => clockReadings.shift() ?? ENDED_AT;
  const environment = { projectDirectory, runLink: RUN_LINK, now, checkCommands: CHECK_COMMANDS };
  const step = new BuildStep({ tracker, codeHost, harness }, environment);
  return { projectDirectory, tracker, codeHost, harness, step };
}

const PULL_REQUEST_RESULT = harnessOutput({
  kind: "pull-request",
  branch: "factory/FAC-1",
  title: PULL_REQUEST_TITLE,
  briefPath: BRIEF_PATH,
});

describe("BuildStep.run with a Ready Issue", () => {
  it("moves the Issue from Ready through Building to In Review", async () => {
    const { tracker, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT]);

    await step.run();

    assert.deepEqual(
      tracker.statusChanges.map((change) => change.status),
      ["Building", "In Review"],
    );
    assert.equal(tracker.issue(READY_ISSUE.id).status, "In Review");
  });

  it("opens a PR on the Factory branch with the Decision Brief as its body", async () => {
    const { projectDirectory, codeHost, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT]);

    await step.run();

    assert.deepEqual(codeHost.openedPullRequests, [
      { branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, body: DECISION_BRIEF, branchSource: projectDirectory },
    ]);
  });

  it("links the PR to the Issue and returns it", async () => {
    const { tracker, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT]);

    const outcome = await step.run();

    const pullRequest = { number: 1, url: "https://code-host.test/pull/1" };
    assert.deepEqual(tracker.pullRequestLinks, [{ issueId: READY_ISSUE.id, pullRequest }]);
    assert.deepEqual(outcome, { kind: "built", issue: READY_ISSUE, pullRequest });
  });

  it("posts one run comment recording the Build", async () => {
    const { tracker, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT]);

    await step.run();

    assert.equal(tracker.comments.length, 1);
    const comment = tracker.comments[0];
    assert.ok(comment);
    assert.equal(comment.issueId, READY_ISSUE.id);
    assert.deepEqual(RunComment.parse(comment.body), {
      step: "build",
      result: "succeeded",
      startedAt: STARTED_AT.toISOString(),
      endedAt: ENDED_AT.toISOString(),
      runLink: RUN_LINK,
      from: "ready",
    });
  });

  it("builds the highest-ranked Ready Issue", async () => {
    const lowerIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2", priority: "low" };
    const { tracker, step } = await buildScenario([lowerIssue, READY_ISSUE], [PULL_REQUEST_RESULT]);

    await step.run();

    assert.equal(tracker.issue(lowerIssue.id).status, "Ready");
    assert.equal(tracker.issue(READY_ISSUE.id).status, "In Review");
  });

  it("rejects with the report when the Build fails", async () => {
    const failedResult = harnessOutput({ kind: "failed", report: "The schema is missing." });
    const { codeHost, step } = await buildScenario([READY_ISSUE], [failedResult]);

    await assert.rejects(step.run(), /The schema is missing\./);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });

  it("rejects naming both branches when the agent reports another branch", async () => {
    const otherBranchResult = harnessOutput({
      kind: "pull-request",
      branch: "agent/fac-1-part-01",
      title: PULL_REQUEST_TITLE,
      briefPath: BRIEF_PATH,
    });
    const { codeHost, step } = await buildScenario([READY_ISSUE], [otherBranchResult]);

    await assert.rejects(step.run(), /agent\/fac-1-part-01.*factory\/FAC-1/s);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });
});

describe("BuildStep.run without a Ready Issue", () => {
  it("idles without calling the Harness", async () => {
    const backlogIssue: Issue = { ...READY_ISSUE, status: "Backlog" };
    const { harness, step } = await buildScenario([backlogIssue], []);

    const outcome = await step.run();

    assert.deepEqual(outcome, { kind: "idle", reason: "no-ready-issue" });
    assert.deepEqual(harness.requests, []);
  });
});

describe("BuildStep.start", () => {
  it("moves the top Ready Issue to Building and returns the started Build", async () => {
    const lowerIssue: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2", priority: "low" };
    const { tracker, step } = await buildScenario([lowerIssue, READY_ISSUE], []);

    const outcome = await step.start();

    assert.deepEqual(tracker.statusChanges, [{ issueId: READY_ISSUE.id, status: "Building" }]);
    assert.deepEqual(outcome, {
      kind: "started",
      startedBuild: { issue: READY_ISSUE, branch: "factory/FAC-1", startedAt: STARTED_AT.toISOString() },
    });
  });

  it("idles without a Ready Issue", async () => {
    const { tracker, step } = await buildScenario([{ ...READY_ISSUE, status: "Backlog" }], []);

    const outcome = await step.start();

    assert.deepEqual(outcome, { kind: "idle", reason: "no-ready-issue" });
    assert.deepEqual(tracker.statusChanges, []);
  });
});

const BUILDING_ISSUE: Issue = { ...READY_ISSUE, status: "Building" };
const STARTED_BUILD = { issue: READY_ISSUE, branch: "factory/FAC-1", startedAt: STARTED_AT.toISOString() };
const BUNDLE_PATH = "/handoff/branch.bundle";
const PULL_REQUEST_REPORT = { kind: "pull-request", branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, decisionBrief: DECISION_BRIEF } as const;

class FinishScenarios {
  static create() {
    const tracker = new FakeTracker([BUILDING_ISSUE]);
    const codeHost = new FakeCodeHost();
    const environment = { projectDirectory: tmpdir(), runLink: RUN_LINK, now: () => ENDED_AT, checkCommands: [] };
    const step = new BuildStep({ tracker, codeHost, harness: new FakeHarness([]) }, environment);
    return { tracker, codeHost, step };
  }
}

describe("BuildStep.finish", () => {
  it("opens a PR from the branch source with the Decision Brief as its body", async () => {
    const { codeHost, step } = FinishScenarios.create();

    await step.finish(STARTED_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    assert.deepEqual(codeHost.openedPullRequests, [
      { branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, body: DECISION_BRIEF, branchSource: BUNDLE_PATH },
    ]);
  });

  it("links the PR, moves the Issue to In Review and returns the PR", async () => {
    const { tracker, step } = FinishScenarios.create();

    const outcome = await step.finish(STARTED_BUILD, PULL_REQUEST_REPORT, BUNDLE_PATH);

    const pullRequest = { number: 1, url: "https://code-host.test/pull/1" };
    assert.deepEqual(tracker.pullRequestLinks, [{ issueId: READY_ISSUE.id, pullRequest }]);
    assert.deepEqual(tracker.statusChanges, [{ issueId: READY_ISSUE.id, status: "In Review" }]);
    assert.deepEqual(outcome, { kind: "built", issue: READY_ISSUE, pullRequest });
  });

  it("posts one run comment from the Build's start to now", async () => {
    const { tracker, step } = FinishScenarios.create();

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
    const { codeHost, step } = FinishScenarios.create();

    await assert.rejects(step.finish(STARTED_BUILD, { kind: "failed", report: "The schema is missing." }, BUNDLE_PATH), /The schema is missing\./);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });

  it("rejects naming both branches when the report names another branch than the started Build", async () => {
    const { codeHost, step } = FinishScenarios.create();
    const otherBranchReport = { ...PULL_REQUEST_REPORT, branch: "main" };

    await assert.rejects(step.finish(STARTED_BUILD, otherBranchReport, BUNDLE_PATH), /main.*factory\/FAC-1/s);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });
});
