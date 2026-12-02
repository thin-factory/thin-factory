import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { ProcessRunner, type ProcessOutcome } from "../../src/agent-run/process-runner.ts";

const FACTORY_EXECUTABLE = fileURLToPath(new URL("../../bin/factory", import.meta.url));

class FactoryExecutable {
  static run(args: readonly string[]): Promise<ProcessOutcome> {
    return new ProcessRunner().run({
      command: process.execPath,
      args: [FACTORY_EXECUTABLE, ...args],
      workingDirectory: tmpdir(),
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
