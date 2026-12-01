import { z } from "zod";
import type { Harness, HarnessRequest, HarnessResult } from "../../ports/harness.ts";
import type { ProcessRunner } from "../../process/process-runner.ts";

export class ClaudeCodeHarness implements Harness {
  private static readonly COMMAND = "claude";

  private static readonly ENVELOPE_SCHEMA = z.object({ is_error: z.boolean(), result: z.string() });

  private static readonly SUCCESS_EXIT_CODE = 0;

  private readonly processRunner: ProcessRunner;

  constructor(processRunner: ProcessRunner) {
    this.processRunner = processRunner;
  }

  async run(request: HarnessRequest): Promise<HarnessResult> {
    const outcome = await this.processRunner.run({
      command: ClaudeCodeHarness.COMMAND,
      args: ["-p", "--output-format", "json", "--permission-mode", "bypassPermissions"],
      workingDirectory: request.workingDirectory,
      input: request.prompt,
    });
    const envelope = ClaudeCodeHarness.ENVELOPE_SCHEMA.parse(JSON.parse(outcome.stdout));
    const succeeded = outcome.exitCode === ClaudeCodeHarness.SUCCESS_EXIT_CODE && !envelope.is_error;
    return { succeeded, output: envelope.result };
  }
}
