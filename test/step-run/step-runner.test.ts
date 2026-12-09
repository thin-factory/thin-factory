import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { AgentRunner, type AgentRequest, type AgentRunOutcome } from "../../src/agent-run/agent-runner.ts";
import { KitPrompt } from "../../src/agent-run/kit-prompt.ts";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";
import { StepRunner } from "../../src/step-run/step-runner.ts";
import { HarnessStub } from "../support/harness-stub.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

class RecordingAgentRunner extends AgentRunner {
  readonly requests: AgentRequest[] = [];

  constructor() {
    super(new ProcessRunner());
  }

  override run(request: AgentRequest): Promise<AgentRunOutcome> {
    this.requests.push(request);
    return Promise.resolve({ kind: "succeeded" });
  }
}

describe("StepRunner.run", () => {
  it("runs the Step's agent with the Kit prompt for its Step, the configured Linear tracker, GitHub and the default Status Lines", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: linear, project: 1a2b3c4d5e6f }\n");
    await writeFile(path.join(projectDirectory, "AGENTS.md"), "# Project\n");
    const event = { kind: "dispatch", step: "triage" } as const;

    const outcome = await new StepRunner(new AgentRunner(new ProcessRunner())).run("triage", {
      event,
      projectDirectory,
      thinFactoryDirectory: THIN_FACTORY_DIRECTORY,
      environment: { PATH: harnessStub.searchPath() },
      config: await ConfiguredProject.validConfigOf(projectDirectory),
    });

    const expectedPrompt = await KitPrompt.compose(
      "triage",
      { thinFactoryDirectory: THIN_FACTORY_DIRECTORY, projectDirectory, trackerProvider: "linear", codeHostProvider: "github" },
      { event, statusLines: true },
    );
    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.equal(await harnessStub.recordedInput(), expectedPrompt);
  });

  it("lists no Tracker docs in the prompt when the config has no tracker", async () => {
    const projectDirectory = await ConfiguredProject.withoutConfig();
    const agentRunner = new RecordingAgentRunner();

    await new StepRunner(agentRunner).run("triage", {
      event: { kind: "dispatch", step: "triage" },
      projectDirectory,
      thinFactoryDirectory: THIN_FACTORY_DIRECTORY,
      environment: {},
      config: await ConfiguredProject.validConfigOf(projectDirectory),
    });

    const request = agentRunner.requests[0];
    assert.ok(request, "the agent ran");
    assert.doesNotMatch(request.prompt, /providers\/tracker\//);
    assert.match(request.prompt, /providers\/code-host\/github\//);
  });

  it("lists the GitHub tracker's docs in the prompt and no Linear doc when the config's tracker is GitHub", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: github, project: acme/7 }\n");
    const agentRunner = new RecordingAgentRunner();

    await new StepRunner(agentRunner).run("triage", {
      event: { kind: "dispatch", step: "triage" },
      projectDirectory,
      thinFactoryDirectory: THIN_FACTORY_DIRECTORY,
      environment: {},
      config: await ConfiguredProject.validConfigOf(projectDirectory),
    });

    const request = agentRunner.requests[0];
    assert.ok(request, "the agent ran");
    assert.match(request.prompt, /providers\/tracker\/github\/mapping\.md/);
    assert.match(request.prompt, /providers\/tracker\/github\/usage\.md/);
    assert.doesNotMatch(request.prompt, /providers\/tracker\/linear\//);
  });

  it("runs the agent with the Harness, timeout and Status Lines the Project config sets", async () => {
    const projectDirectory = await ConfiguredProject.withConfig(
      "harness: { triage: { provider: claude-code, model: claude-haiku } }\nagent_timeout_minutes: 5\nstatus_lines: false\n",
    );
    const agentRunner = new RecordingAgentRunner();
    const event = { kind: "dispatch", step: "triage" } as const;

    await new StepRunner(agentRunner).run("triage", {
      event,
      projectDirectory,
      thinFactoryDirectory: THIN_FACTORY_DIRECTORY,
      environment: {},
      config: await ConfiguredProject.validConfigOf(projectDirectory),
    });

    const request = agentRunner.requests[0];
    assert.ok(request, "the agent ran");
    assert.deepEqual(request.selection, { harness: "claude-code", model: "claude-haiku" });
    assert.equal(request.timeoutMinutes, 5);
    assert.match(request.prompt, /^Status Lines: off$/m);
  });
});
