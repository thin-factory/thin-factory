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

  private static readonly PASSED_VARIABLES = [
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_API_KEY",
    "PATH",
    "HOME",
    "TMPDIR",
    "USER",
    "SHELL",
    "TERM",
    "LANG",
    "LC_ALL",
    "CI",
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
  ] as const;

  private readonly processRunner: ProcessRunner;
  private readonly environment: NodeJS.ProcessEnv;

  constructor(processRunner: ProcessRunner, sourceEnvironment: NodeJS.ProcessEnv) {
    this.processRunner = processRunner;
    this.environment = ClaudeCodeHarness.passedEnvironment(sourceEnvironment);
  }

  async run(request: HarnessRequest): Promise<HarnessResult> {
    const outcome = await this.processRunner.run({
      command: ClaudeCodeHarness.COMMAND,
      args: ["-p", "--output-format", "json", "--permission-mode", "bypassPermissions"],
      workingDirectory: request.workingDirectory,
      environment: this.environment,
      input: request.prompt,
    });
    const envelope = ClaudeCodeHarness.parseEnvelope(outcome.stdout);
    if (envelope === undefined) return { succeeded: false, output: ClaudeCodeHarness.describeUnreadable(outcome) };
    const succeeded = outcome.exitCode === ClaudeCodeHarness.SUCCESS_EXIT_CODE && !envelope.is_error;
    return { succeeded, output: envelope.result };
  }

  private static passedEnvironment(sourceEnvironment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const passedEntries = ClaudeCodeHarness.PASSED_VARIABLES.flatMap((name) => {
      const value = sourceEnvironment[name];
      if (value === undefined) return [];
      return [[name, value] as const];
    });
    return Object.fromEntries(passedEntries);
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
