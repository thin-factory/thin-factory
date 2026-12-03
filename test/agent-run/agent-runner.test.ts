import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { AgentRunner, type AgentRequest } from "../../src/agent-run/agent-runner.ts";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";
import { HarnessStub } from "../support/harness-stub.ts";

const FAILING_EXIT_CODE = 3;

const AGENT_TIMEOUT_MINUTES = 1;

const SHORT_AGENT_TIMEOUT_MINUTES = 0.002;

const TEST_TIMEOUT_MILLISECONDS = 3_000;

class AgentRequests {
  static triage(harnessStub: HarnessStub, environment: NodeJS.ProcessEnv = {}): AgentRequest {
    return {
      selection: { harness: "claude-code" },
      prompt: "Triage the Backlog.",
      projectDirectory: tmpdir(),
      environment: { ...environment, PATH: harnessStub.searchPath() },
      timeoutMinutes: AGENT_TIMEOUT_MINUTES,
    };
  }
}

describe("AgentRunner.run outcome", () => {
  it("reports success when the agent exits with 0", async () => {
    const harnessStub = await HarnessStub.install(0);

    const outcome = await new AgentRunner(new ProcessRunner()).run(AgentRequests.triage(harnessStub));

    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.equal(await harnessStub.recordedInput(), "Triage the Backlog.");
  });

  it("reports a failure with the agent's exit code", async () => {
    const harnessStub = await HarnessStub.install(FAILING_EXIT_CODE);

    const outcome = await new AgentRunner(new ProcessRunner()).run(AgentRequests.triage(harnessStub));

    assert.deepEqual(outcome, { kind: "failed", exitCode: FAILING_EXIT_CODE });
  });

  it("reports a Harness executable missing from PATH by its command", async () => {
    const emptyDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-empty-path-"));

    const outcome = await new AgentRunner(new ProcessRunner()).run({ ...AgentRequests.triage(await HarnessStub.install(0)), environment: { PATH: emptyDirectory } });

    assert.deepEqual(outcome, { kind: "harness-not-found", command: "claude" });
  });
});

describe("AgentRunner.run environment", () => {
  it("passes the agent only the variables on its allowlist", async () => {
    const harnessStub = await HarnessStub.install(0);
    const environment = { HOME: "/home/thin-factory", LINEAR_API_KEY: "linear-key", CLAUDE_CODE_OAUTH_TOKEN: "claude-token", THIN_FACTORY_UNLISTED_SECRET: "secret" };

    await new AgentRunner(new ProcessRunner()).run(AgentRequests.triage(harnessStub, environment));

    const variableNames = await harnessStub.recordedVariableNames();
    assert.ok(["PATH", "HOME", "LINEAR_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"].every((name) => variableNames.includes(name)), variableNames.join(", "));
    assert.ok(!variableNames.includes("THIN_FACTORY_UNLISTED_SECRET"), variableNames.join(", "));
  });

  it("passes the agent the Codex credentials", async () => {
    const harnessStub = await HarnessStub.install(0);
    const environment = { CODEX_API_KEY: "codex-key", OPENAI_API_KEY: "openai-key" };

    await new AgentRunner(new ProcessRunner()).run(AgentRequests.triage(harnessStub, environment));

    const variableNames = await harnessStub.recordedVariableNames();
    assert.ok(["CODEX_API_KEY", "OPENAI_API_KEY"].every((name) => variableNames.includes(name)), variableNames.join(", "));
  });
});

describe("AgentRunner.run Build variables", () => {
  it("passes the agent the GitHub token and the pick file", async () => {
    const harnessStub = await HarnessStub.install(0);
    const environment = { GH_TOKEN: "builder-token", THIN_FACTORY_PICK_FILE: "/tmp/thin-factory-pick/pick" };

    await new AgentRunner(new ProcessRunner()).run(AgentRequests.triage(harnessStub, environment));

    const variableNames = await harnessStub.recordedVariableNames();
    assert.ok(["GH_TOKEN", "THIN_FACTORY_PICK_FILE"].every((name) => variableNames.includes(name)), variableNames.join(", "));
  });
});

describe("AgentRunner.run timeout", () => {
  it("reports an agent still running after its timeout as timed out", { timeout: TEST_TIMEOUT_MILLISECONDS }, async () => {
    const harnessStub = await HarnessStub.installHanging();

    const outcome = await new AgentRunner(new ProcessRunner()).run({ ...AgentRequests.triage(harnessStub), timeoutMinutes: SHORT_AGENT_TIMEOUT_MINUTES });

    assert.deepEqual(outcome, { kind: "timed-out" });
  });
});
