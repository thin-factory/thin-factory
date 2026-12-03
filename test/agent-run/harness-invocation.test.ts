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

describe("HarnessInvocation.for codex", () => {
  it("runs codex exec in the Project with the prompt on stdin", () => {
    const invocation = HarnessInvocation.for({ harness: "codex" }, "Triage the Backlog.", "/projects/kudospage");

    assert.deepEqual(invocation, {
      command: "codex",
      args: ["exec", "--dangerously-bypass-approvals-and-sandbox", "-C", "/projects/kudospage", "-"],
      workingDirectory: "/projects/kudospage",
      input: "Triage the Backlog.",
    });
  });

  it("passes the selected model", () => {
    const invocation = HarnessInvocation.for({ harness: "codex", model: "gpt-5-codex" }, "Triage the Backlog.", "/projects/kudospage");

    assert.deepEqual(invocation.args, ["exec", "--dangerously-bypass-approvals-and-sandbox", "-C", "/projects/kudospage", "-m", "gpt-5-codex", "-"]);
  });
});
