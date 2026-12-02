import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { describe, it } from "node:test";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";

const FAILING_EXIT_CODE = 3;

const SIGNALLED_EXIT_CODE = -1;

describe("ProcessRunner.run exit codes", () => {
  it("reports a non-zero exit code with the output", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", `process.stdout.write('out'); process.stderr.write('broken'); process.exit(${String(FAILING_EXIT_CODE)});`],
      workingDirectory: tmpdir(),
    });

    assert.deepEqual(outcome, { exitCode: FAILING_EXIT_CODE, stdout: "out", stderr: "broken" });
  });

  it("reports a process killed by a signal as exit code -1", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", "process.kill(process.pid, 'SIGKILL');"],
      workingDirectory: tmpdir(),
    });

    assert.equal(outcome.exitCode, SIGNALLED_EXIT_CODE);
  });
});
