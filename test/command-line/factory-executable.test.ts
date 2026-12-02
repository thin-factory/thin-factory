import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { ProcessRunner, type ProcessOutcome } from "../../src/agent-run/process-runner.ts";
import { ClaudeStub } from "../support/claude-stub.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

const FACTORY_EXECUTABLE = fileURLToPath(new URL("../../bin/factory", import.meta.url));

const FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

const FAILING_EXIT_CODE = 3;

const TIMED_OUT_EXIT_CODE = 1;

const TEST_TIMEOUT_MILLISECONDS = 10_000;

const CONFIG_INVALID_EXIT_CODE = 1;

const CONFIG_WITH_WRONG_TYPE = "caps: { max_building: one }\n";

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

  it("selects from the Project config's routes instead of the default route table", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("routes:\n  - on: schedule\n    step: build\n    when: { schedule: nightly }\n");

    const outcome = await FactoryExecutable.run(["route", "schedule", "--schedule", "nightly"], { workingDirectory: projectDirectory, environment: process.env });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (nightly) → build\n");
  });

  it("refuses an invalid Project config, naming the bad key, and prints no decision", async () => {
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_WRONG_TYPE);

    const outcome = await FactoryExecutable.run(["route", "schedule", "--schedule", "triage"], { workingDirectory: projectDirectory, environment: process.env });

    assert.equal(outcome.exitCode, CONFIG_INVALID_EXIT_CODE);
    assert.match(outcome.stderr, /^config invalid: caps\.max_building: .*expected number/m);
    assert.equal(outcome.stdout, "");
  });

  it("rejects a schedule event without --schedule", async () => {
    const outcome = await FactoryExecutable.run(["route", "schedule"]);

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /--schedule/);
  });
});

describe("bin/factory run", () => {
  it("runs the Triage agent with its Kit for a dispatch event and exits with the agent's exit code", async () => {
    const claudeStub = await ClaudeStub.install(FAILING_EXIT_CODE);
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-project-"));

    const outcome = await FactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: claudeStub.searchPath() },
    });

    assert.equal(outcome.exitCode, FAILING_EXIT_CODE, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (triage) → triage\n");
    const triageKit = path.join(FACTORY_DIRECTORY, "kits/triage/triage.md");
    assert.ok((await claudeStub.recordedInput()).includes(`. ${triageKit}\n`), "the prompt lists the Triage Kit");
  });

  it("exits with 0 when the agent succeeds", async () => {
    const claudeStub = await ClaudeStub.install(0);
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-project-"));

    const outcome = await FactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: claudeStub.searchPath() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
  });

  it("rejects a Step it cannot run yet, naming it, without calling an agent", async () => {
    const claudeStub = await ClaudeStub.install(0);
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-project-"));

    const outcome = await FactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: claudeStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /build/);
    assert.equal(outcome.stdout, "");
  });

  it("shows the agent's output, so a failed run names its cause", async () => {
    const claudeStub = await ClaudeStub.installFailing(FAILING_EXIT_CODE, "Invalid API key");
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-project-"));

    const outcome = await FactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: claudeStub.searchPath() },
    });

    assert.equal(outcome.exitCode, FAILING_EXIT_CODE);
    assert.match(outcome.stderr, /Invalid API key/);
  });

  it("exits with 1 when the agent runs past the Project's agent_timeout_minutes", { timeout: TEST_TIMEOUT_MILLISECONDS }, async () => {
    const claudeStub = await ClaudeStub.installHanging();
    const projectDirectory = await ConfiguredProject.withConfig("agent_timeout_minutes: 0.02\n");

    const outcome = await FactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: claudeStub.searchPath() },
    });

    assert.equal(outcome.exitCode, TIMED_OUT_EXIT_CODE, outcome.stderr);
  });

  it("runs only the Steps the Project config's routes select", async () => {
    const claudeStub = await ClaudeStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig("routes:\n  - on: schedule\n    step: triage\n    when: { schedule: triage }\n");

    const outcome = await FactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: claudeStub.searchPath() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (triage) → no route\n");
    await assert.rejects(claudeStub.recordedInput());
  });

  it("refuses an invalid Project config, naming the bad key, without calling an agent", async () => {
    const claudeStub = await ClaudeStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_WRONG_TYPE);

    const outcome = await FactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: claudeStub.searchPath() },
    });

    assert.equal(outcome.exitCode, CONFIG_INVALID_EXIT_CODE);
    assert.match(outcome.stderr, /^config invalid: caps\.max_building: .*expected number/m);
    assert.equal(outcome.stdout, "");
    await assert.rejects(claudeStub.recordedInput());
  });
});
