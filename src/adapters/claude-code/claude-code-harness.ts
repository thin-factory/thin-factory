import { z } from "zod";
import type { Harness, HarnessRequest, HarnessResult } from "../../ports/harness.ts";
import type { ProcessOutcome, ProcessRunner } from "../../process/process-runner.ts";

interface ResultEnvelope {
  readonly is_error: boolean;
  readonly result: string;
}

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
    const envelope = ClaudeCodeHarness.parseEnvelope(outcome.stdout);
    if (envelope === undefined) return { succeeded: false, output: ClaudeCodeHarness.describeUnreadable(outcome) };
    const succeeded = outcome.exitCode === ClaudeCodeHarness.SUCCESS_EXIT_CODE && !envelope.is_error;
    return { succeeded, output: envelope.result };
  }

  private static parseEnvelope(stdout: string): ResultEnvelope | undefined {
    try {
      return ClaudeCodeHarness.ENVELOPE_SCHEMA.safeParse(JSON.parse(stdout)).data;
    } catch {
      return undefined;
    }
  }

  private static describeUnreadable(outcome: ProcessOutcome): string {
    return [
      `Claude Code ended with exit code ${String(outcome.exitCode)} without a JSON result.`,
      `stdout:\n${outcome.stdout}`,
      `stderr:\n${outcome.stderr}`,
    ].join("\n\n");
  }
}
