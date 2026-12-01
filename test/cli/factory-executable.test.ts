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
});
