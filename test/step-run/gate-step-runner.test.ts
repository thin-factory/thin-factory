import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { AgentRunner } from "../../src/agent-run/agent-runner.ts";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";
import { GithubGateRoundReader } from "../../src/guards/github-gate-round-reader.ts";
import { GithubGuardClient } from "../../src/guards/github-guard-client.ts";
import { GithubPullRequestHeadReader, type GateHeadFacts } from "../../src/guards/github-pull-request-head-reader.ts";
import type { ThinFactoryEvent } from "../../src/routing/thin-factory-event.ts";
import { GateStepRunner } from "../../src/step-run/gate-step-runner.ts";
import { StepRunner, type StepRunContext } from "../../src/step-run/step-runner.ts";
import { LinearGuardClient } from "../../src/tracker/linear/linear-guard-client.ts";
import { LinearIssueStatusReader } from "../../src/tracker/linear/linear-issue-status-reader.ts";
import { ConfiguredProject } from "../support/configured-project.ts";
import { HarnessStub } from "../support/harness-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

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

const CHECKED_HEAD_SHA = "6dcbd2575d7d97bf08b14409965af613a8f808f8";

class StubPullRequestHeadReader extends GithubPullRequestHeadReader {
  readonly readPullRequests: { readonly pullRequestNumber: number; readonly workflowNames: readonly string[] }[] = [];

  private readonly unfinished: readonly string[];

  private readonly hasGateResultAfterChecks: boolean;

  private readonly branch: string;

  constructor(head: { readonly unfinished?: readonly string[]; readonly hasGateResultAfterChecks?: boolean; readonly branch?: string } = {}) {
    super(UNREACHABLE_GITHUB_CLIENT);
    this.unfinished = head.unfinished ?? [];
    this.hasGateResultAfterChecks = head.hasGateResultAfterChecks ?? false;
    this.branch = head.branch ?? "thin-factory/KUD-42";
  }

  override read(pullRequestNumber: number, workflowNames: readonly string[]): Promise<GateHeadFacts> {
    this.readPullRequests.push({ pullRequestNumber, workflowNames });
    const unfinishedWorkflows = workflowNames.filter((workflowName) => this.unfinished.includes(workflowName));
    return Promise.resolve({ sha: CHECKED_HEAD_SHA, branch: this.branch, unfinishedWorkflows, hasGateResultAfterChecks: this.hasGateResultAfterChecks });
  }
}

class StubIssueStatusReader extends LinearIssueStatusReader {
  readonly readIdentifiers: string[] = [];

  private readonly status: string;

  constructor(status = "In Review") {
    super(new LinearGuardClient({ apiKey: "unused", fetchImplementation: () => Promise.reject(new Error("the test reads Linear through stubs")), thinFactoryDirectory: THIN_FACTORY_DIRECTORY }));
    this.status = status;
  }

  override statusOf(identifier: string): Promise<string> {
    this.readIdentifiers.push(identifier);
    return Promise.resolve(this.status);
  }
}

interface GateRunCollaborators {
  readonly gateRoundReader?: GithubGateRoundReader;
  readonly pullRequestHeadReader?: GithubPullRequestHeadReader;
  readonly issueStatusReader?: LinearIssueStatusReader;
}

const CHECKS_COMPLETED: ThinFactoryEvent = { kind: "checks.completed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, conclusion: "success" };

const CONFIG_WITH_TWO_WORKFLOWS = "ci_workflows: [CI, E2E]\n";

class GateRun {
  static async context(harnessStub: HarnessStub, event: ThinFactoryEvent, configText = ""): Promise<StepRunContext> {
    const projectDirectory = await ConfiguredProject.withConfig(configText);
    return {
      event,
      projectDirectory,
      thinFactoryDirectory: THIN_FACTORY_DIRECTORY,
      environment: { PATH: harnessStub.searchPath() },
      config: await ConfiguredProject.validConfigOf(projectDirectory),
    };
  }

  static runnerOf(collaborators: GateRunCollaborators): GateStepRunner {
    return new GateStepRunner({
      stepRunner: new StepRunner(new AgentRunner(new ProcessRunner())),
      gateRoundReader: collaborators.gateRoundReader ?? new StubGateRoundReader(0),
      pullRequestHeadReader: collaborators.pullRequestHeadReader ?? new StubPullRequestHeadReader(),
      issueStatusReader: collaborators.issueStatusReader ?? new StubIssueStatusReader(),
    });
  }
}

describe("GateStepRunner.run", () => {
  it("counts the failed rounds of the PR a checks.completed event names and states its round in the prompt", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(1);
    const event: ThinFactoryEvent = { kind: "checks.completed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, conclusion: "success" };

    const outcome = await GateRun.runnerOf({ gateRoundReader }).run(await GateRun.context(harnessStub, event));

    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.deepEqual(gateRoundReader.countedPullRequests, [57]);
    assert.match(await harnessStub.recordedInput(), /^- pullRequest\.number: 57$/m);
    assert.match(await harnessStub.recordedInput(), /^Gate round: 2 of 3 \(normal\)$/m);
  });

  it("states the final round once max_gate_rounds - 1 rounds failed", async () => {
    const harnessStub = await HarnessStub.install(0);
    const event: ThinFactoryEvent = { kind: "pr.opened", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" }, actor: "thin-factory-builder" };

    await GateRun.runnerOf({ gateRoundReader: new StubGateRoundReader(2) }).run(await GateRun.context(harnessStub, event));

    assert.match(await harnessStub.recordedInput(), /^Gate round: 3 of 3 \(final\)$/m);
  });

  it("counts the rounds of the PR a dispatch names", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(3);

    await GateRun.runnerOf({ gateRoundReader }).run(await GateRun.context(harnessStub, { kind: "dispatch", step: "gate", pullRequestNumber: 57 }));

    assert.deepEqual(gateRoundReader.countedPullRequests, [57]);
    assert.match(await harnessStub.recordedInput(), /^Gate round: 4 of 3 \(exhausted\)$/m);
  });

  it("runs the agent once without a round when main moved, leaving it to find the PRs In Review", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(0);

    const outcome = await GateRun.runnerOf({ gateRoundReader }).run(await GateRun.context(harnessStub, { kind: "main.moved" }));

    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.deepEqual(gateRoundReader.countedPullRequests, []);
    assert.doesNotMatch(await harnessStub.recordedInput(), /Gate round/);
  });

  it("waits without counting rounds or calling the agent while a listed CI workflow hasn't finished on the PR head", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(0);
    const pullRequestHeadReader = new StubPullRequestHeadReader({ unfinished: ["E2E"] });

    const outcome = await GateRun.runnerOf({ gateRoundReader, pullRequestHeadReader }).run(await GateRun.context(harnessStub, CHECKS_COMPLETED, CONFIG_WITH_TWO_WORKFLOWS));

    assert.deepEqual(outcome, { kind: "waiting", reason: "CI not finished on 6dcbd25 (E2E)" });
    assert.deepEqual(pullRequestHeadReader.readPullRequests, [{ pullRequestNumber: 57, workflowNames: ["CI", "E2E"] }]);
    assert.deepEqual(gateRoundReader.countedPullRequests, []);
    await assert.rejects(harnessStub.recordedInput());
  });

  it("judges the PR once every listed CI workflow finished on its head", async () => {
    const harnessStub = await HarnessStub.install(0);

    const outcome = await GateRun.runnerOf({ pullRequestHeadReader: new StubPullRequestHeadReader() }).run(await GateRun.context(harnessStub, CHECKS_COMPLETED, CONFIG_WITH_TWO_WORKFLOWS));

    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.match(await harnessStub.recordedInput(), /^Gate round: 1 of 3 \(normal\)$/m);
  });

  it("states the head whose CI it checked, so the agent judges exactly that commit", async () => {
    const harnessStub = await HarnessStub.install(0);

    await GateRun.runnerOf({}).run(await GateRun.context(harnessStub, CHECKS_COMPLETED, CONFIG_WITH_TWO_WORKFLOWS));

    assert.match(await harnessStub.recordedInput(), /^Checked head: 6dcbd2575d7d97bf08b14409965af613a8f808f8$/m);
  });

  it("skips a head judged after its CI finished, without counting rounds or calling the agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(0);
    const pullRequestHeadReader = new StubPullRequestHeadReader({ hasGateResultAfterChecks: true });

    const outcome = await GateRun.runnerOf({ gateRoundReader, pullRequestHeadReader }).run(await GateRun.context(harnessStub, CHECKS_COMPLETED));

    assert.deepEqual(outcome, { kind: "skipped", reason: "6dcbd25 already judged" });
    assert.deepEqual(gateRoundReader.countedPullRequests, []);
    await assert.rejects(harnessStub.recordedInput());
  });

  it("judges a head again when the Owner dispatches the Gate for its PR", async () => {
    const harnessStub = await HarnessStub.install(0);
    const pullRequestHeadReader = new StubPullRequestHeadReader({ hasGateResultAfterChecks: true });
    const event: ThinFactoryEvent = { kind: "dispatch", step: "gate", pullRequestNumber: 57 };

    const outcome = await GateRun.runnerOf({ pullRequestHeadReader }).run(await GateRun.context(harnessStub, event));

    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.match(await harnessStub.recordedInput(), /^Gate round: 1 of 3 \(normal\)$/m);
  });

  it("skips the PR while its Issue isn't In Review, as during a fix Build, without counting rounds or calling the agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const gateRoundReader = new StubGateRoundReader(0);
    const issueStatusReader = new StubIssueStatusReader("In Progress");

    const outcome = await GateRun.runnerOf({ gateRoundReader, issueStatusReader }).run(await GateRun.context(harnessStub, CHECKS_COMPLETED));

    assert.deepEqual(outcome, { kind: "skipped", reason: "KUD-42 is In Progress, not In Review" });
    assert.deepEqual(issueStatusReader.readIdentifiers, ["KUD-42"]);
    assert.deepEqual(gateRoundReader.countedPullRequests, []);
    await assert.rejects(harnessStub.recordedInput());
  });

  it("skips a dispatched PR whose head isn't a Thin Factory branch, without reading an Issue", async () => {
    const harnessStub = await HarnessStub.install(0);
    const issueStatusReader = new StubIssueStatusReader();
    const pullRequestHeadReader = new StubPullRequestHeadReader({ branch: "feature/x" });
    const event: ThinFactoryEvent = { kind: "dispatch", step: "gate", pullRequestNumber: 57 };

    const outcome = await GateRun.runnerOf({ pullRequestHeadReader, issueStatusReader }).run(await GateRun.context(harnessStub, event));

    assert.deepEqual(outcome, { kind: "skipped", reason: "feature/x is not a Thin Factory branch" });
    assert.deepEqual(issueStatusReader.readIdentifiers, []);
    await assert.rejects(harnessStub.recordedInput());
  });
});
