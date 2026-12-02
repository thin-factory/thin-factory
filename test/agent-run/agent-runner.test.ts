import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { describe, it } from "node:test";
import { AgentRunner, type AgentRequest } from "../../src/agent-run/agent-runner.ts";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";
import { ClaudeStub } from "../support/claude-stub.ts";

const FAILING_EXIT_CODE = 3;

class AgentRequests {
  static triage(claudeStub: ClaudeStub): AgentRequest {
    return {
      selection: { harness: "claude-code" },
      prompt: "Triage the Backlog.",
      projectDirectory: tmpdir(),
      environment: { PATH: claudeStub.searchPath() },
    };
  }
}

describe("AgentRunner.run outcome", () => {
  it("reports success when the agent exits with 0", async () => {
    const claudeStub = await ClaudeStub.install(0);

    const outcome = await new AgentRunner(new ProcessRunner()).run(AgentRequests.triage(claudeStub));

    assert.deepEqual(outcome, { kind: "succeeded" });
    assert.equal(await claudeStub.recordedInput(), "Triage the Backlog.");
  });

  it("reports a failure with the agent's exit code", async () => {
    const claudeStub = await ClaudeStub.install(FAILING_EXIT_CODE);

    const outcome = await new AgentRunner(new ProcessRunner()).run(AgentRequests.triage(claudeStub));

    assert.deepEqual(outcome, { kind: "failed", exitCode: FAILING_EXIT_CODE });
  });
});
