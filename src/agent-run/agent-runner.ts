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
  private static readonly SUCCESS_EXIT_CODE = 0;

  private readonly processRunner: ProcessRunner;

  constructor(processRunner: ProcessRunner) {
    this.processRunner = processRunner;
  }

  async run(request: AgentRequest): Promise<AgentRunOutcome> {
    const invocation = HarnessInvocation.for(request.selection, request.prompt, request.projectDirectory);
    const processOutcome = await this.processRunner.run({ ...invocation, environment: request.environment });
    return AgentRunner.outcomeOf(processOutcome);
  }

  private static outcomeOf(processOutcome: ProcessOutcome): AgentRunOutcome {
    if (processOutcome.exitCode === AgentRunner.SUCCESS_EXIT_CODE) return { kind: "succeeded" };
    return { kind: "failed", exitCode: processOutcome.exitCode };
  }
}
