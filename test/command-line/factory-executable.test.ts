import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { ProcessRunner, type ProcessOutcome } from "../../src/agent-run/process-runner.ts";

const FACTORY_EXECUTABLE = fileURLToPath(new URL("../../bin/factory", import.meta.url));

interface FactoryExecutableRun {
  readonly workingDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
}

class FactoryExecutable {
  static run(args: readonly string[], executableRun: FactoryExecutableRun = { workingDirectory: tmpdir(), environment: process.env }): Promise<ProcessOutcome> {
    return new ProcessRunner().run({
      command: process.execPath,
      args: [FACTORY_EXECUTABLE, ...args],
      workingDirectory: executableRun.workingDirectory,
      environment: executableRun.environment,
    });
  }
}

describe("bin/factory", () => {
  it("prints its usage on --help from any directory", async () => {
    const outcome = await FactoryExecutable.run(["--help"]);

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.match(outcome.stdout, /^Usage: factory\b/m);
  });
});

describe("bin/factory route", () => {
  it("prints the Step a routed schedule selects", async () => {
    const outcome = await FactoryExecutable.run(["route", "schedule", "--schedule", "triage"]);

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (triage) → triage\n");
  });

  it("prints no route for a schedule no Route names", async () => {
    const outcome = await FactoryExecutable.run(["route", "schedule", "--schedule", "nightly"]);

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (nightly) → no route\n");
  });

  it("rejects an event it cannot build yet, naming it", async () => {
    const outcome = await FactoryExecutable.run(["route", "pr.comment", "--schedule", "triage"]);

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /pr\.comment/);
  });

  it("rejects a schedule event without --schedule", async () => {
    const outcome = await FactoryExecutable.run(["route", "schedule"]);

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /--schedule/);
  });
});
