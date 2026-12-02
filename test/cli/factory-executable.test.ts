import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { ProcessRunner } from "../../src/process/process-runner.ts";

const PACKAGE_DIRECTORY = fileURLToPath(new URL("../../", import.meta.url));

describe("bin/factory", () => {
  it("lists the build command on --help", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["bin/factory", "--help"],
      workingDirectory: PACKAGE_DIRECTORY,
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.match(outcome.stdout, /^\s+build\b/m);
  });

  it("lists the gate command on --help", async () => {
    const outcome = await new ProcessRunner().run({ command: process.execPath, args: ["bin/factory", "--help"], workingDirectory: PACKAGE_DIRECTORY });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.match(outcome.stdout, /^\s+gate\b/m);
  });

  it("lists every command on --help", async () => {
    const outcome = await new ProcessRunner().run({ command: process.execPath, args: ["bin/factory", "--help"], workingDirectory: PACKAGE_DIRECTORY });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    for (const command of ["triage", "build", "gate", "owner-decision", "main-moved", "init"]) assert.match(outcome.stdout, new RegExp(`^\\s+${command}\\b`, "m"));
  });

  it("rejects a gate start PR number that is not a positive integer before reading any config", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["bin/factory", "gate", "start", "--pull-request", "7abc", "--started-gate", "started-gate.json"],
      workingDirectory: PACKAGE_DIRECTORY,
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /--pull-request.*7abc/);
  });

  it("rejects an init repository that is not an owner/name pair before reading any secret", async () => {
    const outcome = await new ProcessRunner().run({
      command: process.execPath,
      args: ["bin/factory", "init", "--team", "KUD", "--repository", "kudospage; rm -rf ~"],
      workingDirectory: PACKAGE_DIRECTORY,
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /--repository.*kudospage; rm -rf ~/);
  });
});
