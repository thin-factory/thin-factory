import { HarnessInvocation, type HarnessSelection } from "./harness-invocation.ts";
import type { ProcessOutcome, ProcessRunner } from "./process-runner.ts";

export type AgentRunOutcome =
  | { readonly kind: "succeeded" }
  | { readonly kind: "failed"; readonly exitCode: number }
  | { readonly kind: "timed-out" }
  | { readonly kind: "harness-not-found"; readonly command: string };

export interface AgentRequest {
  readonly selection: HarnessSelection;
  readonly prompt: string;
  readonly projectDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly timeoutMinutes: number;
}

export class AgentRunner {
  static readonly PASSED_ENVIRONMENT_VARIABLES: readonly string[] = [
    "PATH",
    "HOME",
    "TMPDIR",
    "USER",
    "SHELL",
    "TERM",
    "LANG",
    "LC_ALL",
    "CI",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "NODE_EXTRA_CA_CERTS",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_API_KEY",
    "CODEX_API_KEY",
    "OPENAI_API_KEY",
    "LINEAR_API_KEY",
    "GH_TOKEN",
    "THIN_FACTORY_PICK_FILE",
  ];

  private static readonly SUCCESS_EXIT_CODE = 0;

  private static readonly MISSING_EXECUTABLE_ERROR_CODE = "ENOENT";

  private static readonly MILLISECONDS_PER_MINUTE = 60_000;

  private readonly processRunner: ProcessRunner;

  constructor(processRunner: ProcessRunner) {
    this.processRunner = processRunner;
  }

  async run(request: AgentRequest): Promise<AgentRunOutcome> {
    const invocation = HarnessInvocation.for(request.selection, request.prompt, request.projectDirectory);
    try {
      const processOutcome = await this.processRunner.run({
        ...invocation,
        environment: AgentRunner.passedEnvironment(request.environment),
        forwardOutputTo: { stdout: process.stdout, stderr: process.stderr },
        timeoutMilliseconds: request.timeoutMinutes * AgentRunner.MILLISECONDS_PER_MINUTE,
      });
      return AgentRunner.outcomeOf(processOutcome);
    } catch (error) {
      if (AgentRunner.isMissingExecutable(error)) return { kind: "harness-not-found", command: invocation.command };
      throw error;
    }
  }

  private static isMissingExecutable(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === AgentRunner.MISSING_EXECUTABLE_ERROR_CODE;
  }

  private static passedEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const passedEntries = AgentRunner.PASSED_ENVIRONMENT_VARIABLES.flatMap((name) => {
      const value = environment[name];
      if (value === undefined) return [];
      return [[name, value] as const];
    });
    return Object.fromEntries(passedEntries);
  }

  private static outcomeOf(processOutcome: ProcessOutcome): AgentRunOutcome {
    if (processOutcome.timedOut) return { kind: "timed-out" };
    if (processOutcome.exitCode === AgentRunner.SUCCESS_EXIT_CODE) return { kind: "succeeded" };
    return { kind: "failed", exitCode: processOutcome.exitCode };
  }
}
