import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ClaudeCodeHarness } from "../../../src/adapters/claude-code/claude-code-harness.ts";
import { ProcessRunner, type ProcessInvocation, type ProcessOutcome } from "../../../src/process/process-runner.ts";

const PROMPT = "Build FAC-1.";
const WORKING_DIRECTORY = "/work/kudospage";
const RESULT_TEXT = "Done.\n\n```json\n{}\n```";

class ScriptedProcessRunner extends ProcessRunner {
  readonly invocations: ProcessInvocation[] = [];
  private readonly outcome: ProcessOutcome;

  constructor(outcome: ProcessOutcome) {
    super();
    this.outcome = outcome;
  }

  override run(invocation: ProcessInvocation): Promise<ProcessOutcome> {
    this.invocations.push(invocation);
    return Promise.resolve(this.outcome);
  }
}

function envelope(fields: { readonly isError: boolean; readonly result: string }): string {
  return JSON.stringify({ type: "result", subtype: "success", is_error: fields.isError, result: fields.result });
}

describe("ClaudeCodeHarness.run", () => {
  it("runs Claude Code headless in the working directory with the prompt on stdin", async () => {
    const processRunner = new ScriptedProcessRunner({
      exitCode: 0,
      stdout: envelope({ isError: false, result: RESULT_TEXT }),
      stderr: "",
    });

    await new ClaudeCodeHarness(processRunner).run({ prompt: PROMPT, workingDirectory: WORKING_DIRECTORY });

    assert.deepEqual(processRunner.invocations, [
      {
        command: "claude",
        args: ["-p", "--output-format", "json", "--permission-mode", "bypassPermissions"],
        workingDirectory: WORKING_DIRECTORY,
        input: PROMPT,
      },
    ]);
  });

  it("returns the result text of the JSON envelope as output", async () => {
    const processRunner = new ScriptedProcessRunner({
      exitCode: 0,
      stdout: envelope({ isError: false, result: RESULT_TEXT }),
      stderr: "",
    });

    const result = await new ClaudeCodeHarness(processRunner).run({ prompt: PROMPT, workingDirectory: WORKING_DIRECTORY });

    assert.deepEqual(result, { succeeded: true, output: RESULT_TEXT });
  });

  it("fails when Claude Code reports an error", async () => {
    const processRunner = new ScriptedProcessRunner({
      exitCode: 0,
      stdout: envelope({ isError: true, result: "The session hit its limit." }),
      stderr: "",
    });

    const result = await new ClaudeCodeHarness(processRunner).run({ prompt: PROMPT, workingDirectory: WORKING_DIRECTORY });

    assert.deepEqual(result, { succeeded: false, output: "The session hit its limit." });
  });

  it("fails when Claude Code exits non-zero", async () => {
    const processRunner = new ScriptedProcessRunner({
      exitCode: 1,
      stdout: envelope({ isError: false, result: RESULT_TEXT }),
      stderr: "",
    });

    const result = await new ClaudeCodeHarness(processRunner).run({ prompt: PROMPT, workingDirectory: WORKING_DIRECTORY });

    assert.equal(result.succeeded, false);
  });

  it("fails with the exit code and stderr when stdout is not a JSON envelope", async () => {
    const processRunner = new ScriptedProcessRunner({ exitCode: 1, stdout: "", stderr: "Invalid API key" });

    const result = await new ClaudeCodeHarness(processRunner).run({ prompt: PROMPT, workingDirectory: WORKING_DIRECTORY });

    assert.equal(result.succeeded, false);
    assert.match(result.output, /exit code 1/);
    assert.match(result.output, /Invalid API key/);
  });
});
