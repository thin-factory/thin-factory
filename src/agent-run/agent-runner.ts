import { HarnessInvocation, type HarnessSelection } from "./harness-invocation.ts";
import type { ProcessOutcome, ProcessRunner } from "./process-runner.ts";

export type AgentRunOutcome = { readonly kind: "succeeded" } | { readonly kind: "failed"; readonly exitCode: number };

export interface AgentRequest {
  readonly selection: HarnessSelection;
  readonly prompt: string;
  readonly projectDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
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
    "LINEAR_API_KEY",
  ];

  private static readonly SUCCESS_EXIT_CODE = 0;

  private readonly processRunner: ProcessRunner;

  constructor(processRunner: ProcessRunner) {
    this.processRunner = processRunner;
  }

  async run(request: AgentRequest): Promise<AgentRunOutcome> {
    const invocation = HarnessInvocation.for(request.selection, request.prompt, request.projectDirectory);
    const processOutcome = await this.processRunner.run({ ...invocation, environment: AgentRunner.passedEnvironment(request.environment) });
    return AgentRunner.outcomeOf(processOutcome);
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
    if (processOutcome.exitCode === AgentRunner.SUCCESS_EXIT_CODE) return { kind: "succeeded" };
    return { kind: "failed", exitCode: processOutcome.exitCode };
  }
}
