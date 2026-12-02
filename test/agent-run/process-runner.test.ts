import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { Writable } from "node:stream";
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

class CollectingStream extends Writable {
  private readonly chunks: Buffer[] = [];

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void): void {
    this.chunks.push(chunk);
    callback();
  }

  text(): string {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

describe("ProcessRunner.run output forwarding", () => {
  it("copies the process's stdout and stderr to the given streams as it runs", async () => {
    const stdout = new CollectingStream();
    const stderr = new CollectingStream();

    await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", "process.stdout.write('progress'); process.stderr.write('reason');"],
      workingDirectory: tmpdir(),
      forwardOutputTo: { stdout, stderr },
    });

    assert.deepEqual([stdout.text(), stderr.text()], ["progress", "reason"]);
  });
});
