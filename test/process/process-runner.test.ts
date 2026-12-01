import assert from "node:assert/strict";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ProcessRunner } from "../../src/process/process-runner.ts";

const FAILING_EXIT_CODE = 3;

describe("ProcessRunner.run", () => {
  it("captures the exit code, stdout and stderr", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", "process.stdout.write('out'); process.stderr.write('err');"],
      workingDirectory: tmpdir(),
    });

    assert.deepEqual(outcome, { exitCode: 0, stdout: "out", stderr: "err" });
  });

  it("captures a non-zero exit code", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", `process.stderr.write('broken'); process.exit(${String(FAILING_EXIT_CODE)});`],
      workingDirectory: tmpdir(),
    });

    assert.deepEqual(outcome, { exitCode: FAILING_EXIT_CODE, stdout: "", stderr: "broken" });
  });

  it("runs in the working directory with the given environment", async () => {
    const workingDirectory = await realpath(await mkdtemp(path.join(tmpdir(), "factory-process-runner-")));

    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["-e", "process.stdout.write(process.cwd() + ':' + process.env.FACTORY_PROBE);"],
      workingDirectory,
      environment: { FACTORY_PROBE: "probe" },
    });

    assert.equal(outcome.stdout, `${workingDirectory}:probe`);
  });

  it("rejects naming the command when it cannot start", async () => {
    const invocation = { command: "factory-missing-command", args: [], workingDirectory: tmpdir() };

    await assert.rejects(new ProcessRunner().run(invocation), /factory-missing-command/);
  });
});
