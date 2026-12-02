import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HarnessResult } from "../../src/ports/harness.ts";
import type { StartedGate } from "../../src/steps/gate-step.ts";
import { InstructionLibrary } from "../../src/steps/instruction-library.ts";
import { ReviewabilityAgent } from "../../src/steps/reviewability-agent.ts";
import { FakeHarness } from "../fakes/fake-harness.ts";

const PROJECT_DIRECTORY = "/work/kudospage";
const PULL_REQUEST_DIRECTORY = "/work/pull-request";
const STARTED_GATE: StartedGate = {
  issue: {
    id: "issue-1",
    identifier: "FAC-1",
    title: "Let visitors leave kudos",
    description: "Visitors can post a kudos message on a page.\n\n- A kudos shows on the page after posting.",
    status: "In Review",
    priority: "high",
    rank: 1,
    held: false,
    needsOwner: false,
    blockers: [],
  },
  pullRequestNumber: 7,
  headSha: "head-sha-1",
  pullRequestBody: "## Why\n\nVisitors want to say thanks.\n",
  startedAt: "2026-12-02T10:00:00.000Z",
};

class ReviewabilityScenarios {
  static verdict(result: unknown): HarnessResult {
    return { succeeded: true, output: `Reviewed.\n\n\`\`\`json\n${JSON.stringify(result)}\n\`\`\`\n` };
  }

  static create(harnessResult: HarnessResult, guidance?: string) {
    const harness = new FakeHarness([harnessResult]);
    const directories = { projectDirectory: PROJECT_DIRECTORY, pullRequestDirectory: PULL_REQUEST_DIRECTORY };
    const environment = guidance === undefined ? directories : { ...directories, guidance };
    return { harness, agent: new ReviewabilityAgent(harness, environment) };
  }
}

describe("ReviewabilityAgent.run", () => {
  it("runs the Reviewability Check instruction on the Issue and the PR description in the project directory, naming the PR head checkout", async () => {
    const { harness, agent } = ReviewabilityScenarios.create(ReviewabilityScenarios.verdict({ verdict: "pass" }));
    const instruction = await InstructionLibrary.read("reviewability-check");

    await agent.run(STARTED_GATE);

    const request = harness.requests[0];
    assert.ok(request);
    assert.equal(request.workingDirectory, PROJECT_DIRECTORY);
    assert.ok(request.prompt.includes(instruction));
    assert.ok(request.prompt.includes(STARTED_GATE.issue.identifier));
    assert.ok(request.prompt.includes(STARTED_GATE.issue.title));
    assert.ok(request.prompt.includes(STARTED_GATE.issue.description));
    assert.ok(request.prompt.includes(`## PR description\n\n${STARTED_GATE.pullRequestBody}`));
    assert.ok(request.prompt.includes(`## PR head checkout\n\n${PULL_REQUEST_DIRECTORY}`));
    assert.ok(!request.prompt.includes("## Project guidance"));
  });

  it("adds the Project guidance to the prompt", async () => {
    const { harness, agent } = ReviewabilityScenarios.create(ReviewabilityScenarios.verdict({ verdict: "pass" }), "Every page change needs a screenshot.");

    await agent.run(STARTED_GATE);

    assert.ok(harness.requests[0]?.prompt.includes("## Project guidance\n\nEvery page change needs a screenshot."));
  });

  it("returns the agent's verdict", async () => {
    const failResult = { verdict: "fail", report: "The PR description has no before and after." };
    const { agent } = ReviewabilityScenarios.create(ReviewabilityScenarios.verdict(failResult));

    assert.deepEqual(await agent.run(STARTED_GATE), failResult);
  });
});

describe("ReviewabilityAgent.run on a Harness failure", () => {
  it("fails the check with the Harness output when the Harness did not succeed", async () => {
    const { agent } = ReviewabilityScenarios.create({ succeeded: false, output: "Rate limited." });

    const result = await agent.run(STARTED_GATE);

    assert.equal(result.verdict, "fail");
    assert.match(result.report, /Rate limited\./);
  });

  it("fails the check naming the error when the Harness throws", async () => {
    const throwingHarness = { run: () => Promise.reject(new Error("claude was killed by SIGKILL")) };
    const agent = new ReviewabilityAgent(throwingHarness, { projectDirectory: PROJECT_DIRECTORY, pullRequestDirectory: PULL_REQUEST_DIRECTORY });

    const result = await agent.run(STARTED_GATE);

    assert.equal(result.verdict, "fail");
    assert.match(result.report, /claude was killed by SIGKILL/);
  });
});
