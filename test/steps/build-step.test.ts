import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { HarnessResult } from "../../src/ports/harness.ts";
import { BuildStep } from "../../src/steps/build-step.ts";
import { InstructionLibrary } from "../../src/steps/instruction-library.ts";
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

interface ScenarioOptions {
  readonly checkCommands?: readonly string[];
  readonly guidance?: string;
}

async function buildScenario(issues: readonly Issue[], harnessResults: readonly HarnessResult[], options: ScenarioOptions = {}) {
  const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-build-step-"));
  await writeFile(path.join(projectDirectory, BRIEF_PATH), DECISION_BRIEF);
  const tracker = new FakeTracker(issues);
  const codeHost = new FakeCodeHost();
  const harness = new FakeHarness(harnessResults);
  const clockReadings = [STARTED_AT, ENDED_AT];
  const now = () => clockReadings.shift() ?? ENDED_AT;
  const checkCommands = options.checkCommands ?? CHECK_COMMANDS;
  const environment = { projectDirectory, runLink: RUN_LINK, now, checkCommands };
  const guidance = options.guidance;
  const environmentWithGuidance = guidance === undefined ? environment : { ...environment, guidance };
  const step = new BuildStep({ tracker, codeHost, harness }, environmentWithGuidance);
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
      { branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, body: DECISION_BRIEF, workingDirectory: projectDirectory },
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

  it("runs the Build instruction on the Issue in the project directory", async () => {
    const { projectDirectory, harness, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT]);
    const buildInstruction = await InstructionLibrary.read("build");

    await step.run();

    const request = harness.requests[0];
    assert.ok(request);
    assert.equal(request.workingDirectory, projectDirectory);
    assert.ok(request.prompt.includes(buildInstruction));
    assert.ok(request.prompt.includes(READY_ISSUE.identifier));
    assert.ok(request.prompt.includes(READY_ISSUE.title));
    assert.ok(request.prompt.includes(READY_ISSUE.description));
    assert.ok(request.prompt.includes("factory/FAC-1"));
  });

  it("rejects a Decision Brief that links outside the project directory", async () => {
    const outsideDirectory = await mkdtemp(path.join(tmpdir(), "factory-outside-"));
    const outsideFile = path.join(outsideDirectory, "secrets.env");
    await writeFile(outsideFile, "LINEAR_API_KEY=lin_api_secret\n");
    const linkedResult = harnessOutput({ kind: "pull-request", branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, briefPath: "linked.md" });
    const { projectDirectory, codeHost, step } = await buildScenario([READY_ISSUE], [linkedResult]);
    await symlink(outsideFile, path.join(projectDirectory, "linked.md"));

    await assert.rejects(step.run(), /Decision Brief linked\.md is outside the project directory/);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });

  it("rejects a Decision Brief that is not a regular file", async () => {
    const directoryResult = harnessOutput({ kind: "pull-request", branch: "factory/FAC-1", title: PULL_REQUEST_TITLE, briefPath: "notes" });
    const { projectDirectory, codeHost, step } = await buildScenario([READY_ISSUE], [directoryResult]);
    await mkdir(path.join(projectDirectory, "notes"));

    await assert.rejects(step.run(), /Decision Brief notes is not a regular file/);
    assert.deepEqual(codeHost.openedPullRequests, []);
  });

  it("lists the check commands in the prompt", async () => {
    const { harness, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT]);

    await step.run();

    assert.ok(harness.requests[0]?.prompt.includes("## Check commands\n\n- `pnpm typecheck`\n- `pnpm test`"));
  });

  it("states that there are no check commands when none are configured", async () => {
    const { harness, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT], { checkCommands: [] });

    await step.run();

    assert.ok(harness.requests[0]?.prompt.includes("## Check commands\n\nNone."));
  });

  it("adds the Project guidance to the prompt", async () => {
    const guidance = "Keep pages under 50 KB.";
    const { harness, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT], { guidance });

    await step.run();

    assert.ok(harness.requests[0]?.prompt.includes(`## Project guidance\n\n${guidance}`));
  });

  it("leaves the Project guidance out when there is none", async () => {
    const { harness, step } = await buildScenario([READY_ISSUE], [PULL_REQUEST_RESULT]);

    await step.run();

    assert.ok(!harness.requests[0]?.prompt.includes("## Project guidance"));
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
