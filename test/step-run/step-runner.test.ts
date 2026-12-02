import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { AgentRunner } from "../../src/agent-run/agent-runner.ts";
import { KitPrompt } from "../../src/agent-run/kit-prompt.ts";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";
import { StepRunner } from "../../src/step-run/step-runner.ts";
import { ClaudeStub } from "../support/claude-stub.ts";

const FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

describe("StepRunner.run", () => {
  it("runs the Step's agent with the Kit prompt for its Step, Linear and the default Status Lines", async () => {
    const claudeStub = await ClaudeStub.install(0);
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-project-"));
    await writeFile(path.join(projectDirectory, "AGENTS.md"), "# Project\n");
    const event = { kind: "dispatch", step: "triage" } as const;

    const outcome = await new StepRunner(new AgentRunner(new ProcessRunner())).run("triage", {
      event,
      projectDirectory,
      factoryDirectory: FACTORY_DIRECTORY,
      environment: { PATH: claudeStub.searchPath() },
    });

    const expectedPrompt = await KitPrompt.compose(
      "triage",
      { factoryDirectory: FACTORY_DIRECTORY, projectDirectory, trackerProvider: "linear" },
      { event, statusLines: true },
    );
    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.equal(await claudeStub.recordedInput(), expectedPrompt);
  });
});
