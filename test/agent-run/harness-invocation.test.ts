import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HarnessInvocation } from "../../src/agent-run/harness-invocation.ts";

describe("HarnessInvocation.for claude-code", () => {
  it("runs claude -p in the Project with the prompt on stdin", () => {
    const invocation = HarnessInvocation.for({ harness: "claude-code" }, "Triage the Backlog.", "/projects/kudospage");

    assert.deepEqual(invocation, {
      command: "claude",
      args: ["-p", "--permission-mode", "bypassPermissions"],
      workingDirectory: "/projects/kudospage",
      input: "Triage the Backlog.",
    });
  });

  it("passes the selected model", () => {
    const invocation = HarnessInvocation.for({ harness: "claude-code", model: "claude-haiku" }, "Triage the Backlog.", "/projects/kudospage");

    assert.deepEqual(invocation.args, ["-p", "--permission-mode", "bypassPermissions", "--model", "claude-haiku"]);
  });
});
