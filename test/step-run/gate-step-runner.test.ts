import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { AgentRunner } from "../../src/agent-run/agent-runner.ts";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";
import { GithubGateRoundReader } from "../../src/guards/github-gate-round-reader.ts";
import { GithubGuardClient } from "../../src/guards/github-guard-client.ts";
import type { FactoryEvent } from "../../src/routing/factory-event.ts";
import { GateStepRunner } from "../../src/step-run/gate-step-runner.ts";
import { StepRunner, type StepRunContext } from "../../src/step-run/step-runner.ts";
import { ConfiguredProject } from "../support/configured-project.ts";
import { HarnessStub } from "../support/harness-stub.ts";

const FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

const UNREACHABLE_GITHUB_CLIENT = new GithubGuardClient({
  repository: "mohasarc/sandbox",
  token: "unused",
  fetchImplementation: () => Promise.reject(new Error("the test reads GitHub through stubs")),
});

class StubGateRoundReader extends GithubGateRoundReader {
  readonly countedPullRequests: number[] = [];

  private readonly failedRounds: number;

  constructor(failedRounds: number) {
    super(UNREACHABLE_GITHUB_CLIENT);
    this.failedRounds = failedRounds;
  }

  override countFailedRounds(pullRequestNumber: number): Promise<number> {
    this.countedPullRequests.push(pullRequestNumber);
    return Promise.resolve(this.failedRounds);
  }
}

class GateRun {
  static async context(harnessStub: HarnessStub, event: FactoryEvent): Promise<StepRunContext> {
    const projectDirectory = await ConfiguredProject.withoutConfig();
    return {
      event,
      projectDirectory,
      factoryDirectory: FACTORY_DIRECTORY,
      environment: { PATH: harnessStub.searchPath() },
      config: await ConfiguredProject.validConfigOf(projectDirectory),
    };
  }

  static runnerOf(gateRoundReader: GithubGateRoundReader): GateStepRunner {
    return new GateStepRunner({ stepRunner: new StepRunner(new AgentRunner(new ProcessRunner())), gateRoundReader });
  }
}

describe("GateStepRunner.run", () => {
  it("counts the failed rounds of the PR a checks.completed event names and states its round in the prompt", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(1);
    const event: FactoryEvent = { kind: "checks.completed", pullRequest: { number: 57, branch: "factory/KUD-42" }, conclusion: "success" };

    const outcome = await GateRun.runnerOf(gateRoundReader).run(await GateRun.context(harnessStub, event));

    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.deepEqual(gateRoundReader.countedPullRequests, [57]);
    assert.match(await harnessStub.recordedInput(), /^- pullRequest\.number: 57$/m);
    assert.match(await harnessStub.recordedInput(), /^Gate round: 2 of 3 \(normal\)$/m);
  });

  it("states the final round once max_gate_rounds - 1 rounds failed", async () => {
    const harnessStub = await HarnessStub.install(0);
    const event: FactoryEvent = { kind: "pr.opened", pullRequest: { number: 57, branch: "factory/KUD-42", author: "factory-builder" }, actor: "factory-builder" };

    await GateRun.runnerOf(new StubGateRoundReader(2)).run(await GateRun.context(harnessStub, event));

    assert.match(await harnessStub.recordedInput(), /^Gate round: 3 of 3 \(final\)$/m);
  });

  it("counts the rounds of the PR a dispatch names", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(3);

    await GateRun.runnerOf(gateRoundReader).run(await GateRun.context(harnessStub, { kind: "dispatch", step: "gate", pullRequestNumber: 57 }));

    assert.deepEqual(gateRoundReader.countedPullRequests, [57]);
    assert.match(await harnessStub.recordedInput(), /^Gate round: 4 of 3 \(exhausted\)$/m);
  });

  it("runs the agent once without a round when main moved, leaving it to find the PRs In Review", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(0);

    const outcome = await GateRun.runnerOf(gateRoundReader).run(await GateRun.context(harnessStub, { kind: "main.moved" }));

    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.deepEqual(gateRoundReader.countedPullRequests, []);
    assert.doesNotMatch(await harnessStub.recordedInput(), /Gate round/);
  });
});
