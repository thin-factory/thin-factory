import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { Issue } from "../../src/domain/issue.ts";
import type { HarnessResult } from "../../src/ports/harness.ts";
import { BuildAgent } from "../../src/steps/build-agent.ts";
import type { StartedBuild } from "../../src/steps/build-step.ts";
import { InstructionLibrary } from "../../src/steps/instruction-library.ts";
import { FakeHarness } from "../fakes/fake-harness.ts";

const BUILDING_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Let visitors leave kudos",
  description: "Visitors can post a kudos message on a page.",
  status: "Building",
  priority: "high",
  rank: 1,
  held: false,
  needsOwner: false,
  blockers: [],
};

const BRANCH = "factory/FAC-1";
const FRESH_BUILD: StartedBuild = { issue: BUILDING_ISSUE, branch: BRANCH, startedAt: "2026-12-02T09:00:00.000Z", issueComments: [], from: "ready" };
const GATE_REPORT = "The PR description has no before and after.";
const FIX_BUILD: StartedBuild = {
  ...FRESH_BUILD,
  from: "gate",
  pullRequest: { number: 7, url: "https://github.com/mohasarc/kudospage/pull/7" },
  gateReport: GATE_REPORT,
};
const BRIEF_PATH = "decision-brief.md";
const DECISION_BRIEF = "## Why\n\nVisitors want to say thanks.\n";
const PULL_REQUEST_TITLE = "Let visitors leave kudos";
const CHECK_COMMANDS = ["pnpm typecheck", "pnpm test"];

interface AgentScenarioOptions {
  readonly checkCommands?: readonly string[];
  readonly guidance?: string;
}

class AgentScenarios {
  static harnessOutput(result: unknown): HarnessResult {
    return { succeeded: true, output: `Done.\n\n\`\`\`json\n${JSON.stringify(result)}\n\`\`\`\n` };
  }

  static async create(harnessResult: HarnessResult, options: AgentScenarioOptions = {}) {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-build-agent-"));
    await writeFile(path.join(projectDirectory, BRIEF_PATH), DECISION_BRIEF);
    const harness = new FakeHarness([harnessResult]);
    const environment = { projectDirectory, checkCommands: options.checkCommands ?? CHECK_COMMANDS };
    const guidance = options.guidance;
    const agent = new BuildAgent(harness, guidance === undefined ? environment : { ...environment, guidance });
    return { projectDirectory, harness, agent };
  }
}

const PULL_REQUEST_RESULT = AgentScenarios.harnessOutput({
  kind: "pull-request",
  branch: BRANCH,
  title: PULL_REQUEST_TITLE,
  briefPath: BRIEF_PATH,
});

describe("BuildAgent.run", () => {
  it("runs the Build instruction on the Issue in the project directory", async () => {
    const { projectDirectory, harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT);
    const buildInstruction = await InstructionLibrary.read("build");

    await agent.run(FRESH_BUILD);

    const request = harness.requests[0];
    assert.ok(request);
    assert.equal(request.workingDirectory, projectDirectory);
    assert.ok(request.prompt.includes(buildInstruction));
    assert.ok(request.prompt.includes(BUILDING_ISSUE.identifier));
    assert.ok(request.prompt.includes(BUILDING_ISSUE.title));
    assert.ok(request.prompt.includes(BUILDING_ISSUE.description));
    assert.ok(request.prompt.includes(`## Branch\n\n${BRANCH}`));
  });

  it("reports the branch, the title and the Decision Brief's text", async () => {
    const { agent } = await AgentScenarios.create(PULL_REQUEST_RESULT);

    const report = await agent.run(FRESH_BUILD);

    assert.deepEqual(report, { kind: "pull-request", branch: BRANCH, title: PULL_REQUEST_TITLE, decisionBrief: DECISION_BRIEF });
  });

  it("reports a failed Build with the agent's report", async () => {
    const { agent } = await AgentScenarios.create(AgentScenarios.harnessOutput({ kind: "failed", report: "The schema is missing." }));

    const report = await agent.run(FRESH_BUILD);

    assert.deepEqual(report, { kind: "failed", report: "The schema is missing." });
  });

  it("reports a too-large Build with the agent's suggested split", async () => {
    const tooLargeResult = { kind: "too-large", suggestedSplit: "1. Store kudos.\n2. Show kudos." };
    const { agent } = await AgentScenarios.create(AgentScenarios.harnessOutput(tooLargeResult));

    const report = await agent.run(FRESH_BUILD);

    assert.deepEqual(report, tooLargeResult);
  });

  it("reports a failed Build naming the error when the Harness throws", async () => {
    const throwingHarness = { run: () => Promise.reject(new Error("claude was killed by SIGKILL")) };
    const agent = new BuildAgent(throwingHarness, { projectDirectory: tmpdir(), checkCommands: CHECK_COMMANDS });

    const report = await agent.run(FRESH_BUILD);

    assert.equal(report.kind, "failed");
    assert.match(report.report, /claude was killed by SIGKILL/);
  });

  it("reports a failed Build for a Decision Brief that links outside the project directory", async () => {
    const outsideDirectory = await mkdtemp(path.join(tmpdir(), "factory-outside-"));
    const outsideFile = path.join(outsideDirectory, "secrets.env");
    await writeFile(outsideFile, "LINEAR_API_KEY=lin_api_secret\n");
    const linkedResult = AgentScenarios.harnessOutput({ kind: "pull-request", branch: BRANCH, title: PULL_REQUEST_TITLE, briefPath: "linked.md" });
    const { projectDirectory, agent } = await AgentScenarios.create(linkedResult);
    await symlink(outsideFile, path.join(projectDirectory, "linked.md"));

    const report = await agent.run(FRESH_BUILD);

    assert.equal(report.kind, "failed");
    assert.match(report.report, /Decision Brief linked\.md is outside the project directory/);
  });

  it("reports a failed Build for a Decision Brief that does not exist", async () => {
    const missingResult = AgentScenarios.harnessOutput({ kind: "pull-request", branch: BRANCH, title: PULL_REQUEST_TITLE, briefPath: "missing.md" });
    const { agent } = await AgentScenarios.create(missingResult);

    const report = await agent.run(FRESH_BUILD);

    assert.equal(report.kind, "failed");
    assert.match(report.report, /missing\.md/);
  });

  it("reports a failed Build for a Decision Brief that is not a regular file", async () => {
    const directoryResult = AgentScenarios.harnessOutput({ kind: "pull-request", branch: BRANCH, title: PULL_REQUEST_TITLE, briefPath: "notes" });
    const { projectDirectory, agent } = await AgentScenarios.create(directoryResult);
    await mkdir(path.join(projectDirectory, "notes"));

    const report = await agent.run(FRESH_BUILD);

    assert.equal(report.kind, "failed");
    assert.match(report.report, /Decision Brief notes is not a regular file/);
  });

  it("lists the check commands in the prompt", async () => {
    const { harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT);

    await agent.run(FRESH_BUILD);

    assert.ok(harness.requests[0]?.prompt.includes("## Check commands\n\n- `pnpm typecheck`\n- `pnpm test`"));
  });

  it("states that there are no check commands when none are configured", async () => {
    const { harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT, { checkCommands: [] });

    await agent.run(FRESH_BUILD);

    assert.ok(harness.requests[0]?.prompt.includes("## Check commands\n\nNone."));
  });

  it("adds the Project guidance to the prompt", async () => {
    const guidance = "Keep pages under 50 KB.";
    const { harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT, { guidance });

    await agent.run(FRESH_BUILD);

    assert.ok(harness.requests[0]?.prompt.includes(`## Project guidance\n\n${guidance}`));
  });

  it("leaves the Project guidance out when there is none", async () => {
    const { harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT);

    await agent.run(FRESH_BUILD);

    assert.ok(!harness.requests[0]?.prompt.includes("## Project guidance"));
  });

  it("puts the Issue comments in the prompt, oldest first, each with its time", async () => {
    const { harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT);
    const issueComments = [
      { body: "Kudos are public.", createdAt: "2026-12-01T08:00:00.000Z" },
      { body: "Keep the kudos short.", createdAt: "2026-12-02T08:00:00.000Z" },
    ];

    await agent.run({ ...FRESH_BUILD, issueComments });

    const prompt = harness.requests[0]?.prompt ?? "";
    assert.ok(prompt.includes("## Issue comments\n\nComment at 2026-12-01T08:00:00.000Z:\n\nKudos are public.\n\nComment at 2026-12-02T08:00:00.000Z:\n\nKeep the kudos short."));
  });

  it("leaves the Issue comments out of the prompt when the Issue has none", async () => {
    const { harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT);

    await agent.run(FRESH_BUILD);

    assert.ok(!(harness.requests[0]?.prompt ?? "").includes("## Issue comments"));
  });

  it("tells a fix Build to continue the PR's existing branch and puts the Gate report in the prompt", async () => {
    const { harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT);

    await agent.run(FIX_BUILD);

    const prompt = harness.requests[0]?.prompt ?? "";
    assert.ok(prompt.includes(`## Fix Build\n\nThe Gate failed PR #7 (https://github.com/mohasarc/kudospage/pull/7). Continue its existing branch origin/${BRANCH}`));
    assert.ok(prompt.includes(`## Gate report\n\n${GATE_REPORT}`));
  });

  it("leaves the fix Build and the Gate report out of a fresh Build's prompt", async () => {
    const { harness, agent } = await AgentScenarios.create(PULL_REQUEST_RESULT);

    await agent.run(FRESH_BUILD);

    const prompt = harness.requests[0]?.prompt ?? "";
    assert.ok(!prompt.includes("## Fix Build"));
    assert.ok(!prompt.includes("## Gate report"));
  });
});
