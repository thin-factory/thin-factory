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

describe("ProcessRunner.run input", () => {
  it("writes the input to the process's stdin", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", "process.stdin.pipe(process.stdout);"],
      workingDirectory: tmpdir(),
      input: "Triage the Backlog.",
    });

    assert.equal(outcome.stdout, "Triage the Backlog.");
  });

  it("reports the exit code when the process exits without reading its input", async () => {
    const unreadInputLength = 4_000_000;

    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", `process.exit(${String(FAILING_EXIT_CODE)});`],
      workingDirectory: tmpdir(),
      input: "x".repeat(unreadInputLength),
    });

    assert.equal(outcome.exitCode, FAILING_EXIT_CODE);
  });
});

describe("ProcessRunner.run environment", () => {
  it("gives the process only the given environment", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", "process.stdout.write(JSON.stringify([process.env.FACTORY_PROBE, process.env.HOME]));"],
      workingDirectory: tmpdir(),
      environment: { FACTORY_PROBE: "probe" },
    });

    assert.equal(outcome.stdout, JSON.stringify(["probe", undefined]));
  });
});
