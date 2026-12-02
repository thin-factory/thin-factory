import type { AgentRunner, AgentRunOutcome } from "../agent-run/agent-runner.ts";
import type { HarnessSelection } from "../agent-run/harness-invocation.ts";
import { KitPrompt } from "../agent-run/kit-prompt.ts";
import type { FactoryEvent, StepName } from "../routing/factory-event.ts";

export interface StepRunContext {
  readonly event: FactoryEvent;
  readonly projectDirectory: string;
  readonly factoryDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
}

export class StepRunner {
  private static readonly TRACKER_PROVIDER = "linear";

  private static readonly DEFAULT_HARNESS: HarnessSelection = { harness: "claude-code" };

  private static readonly DEFAULT_STATUS_LINES = true;

  private static readonly DEFAULT_AGENT_TIMEOUT_MINUTES = 60;

  private readonly agentRunner: AgentRunner;

  constructor(agentRunner: AgentRunner) {
    this.agentRunner = agentRunner;
  }

  async run(step: StepName, context: StepRunContext): Promise<AgentRunOutcome> {
    const prompt = await KitPrompt.compose(
      step,
      { factoryDirectory: context.factoryDirectory, projectDirectory: context.projectDirectory, trackerProvider: StepRunner.TRACKER_PROVIDER },
      { event: context.event, statusLines: StepRunner.DEFAULT_STATUS_LINES },
    );
    return this.agentRunner.run({
      selection: StepRunner.DEFAULT_HARNESS,
      prompt,
      projectDirectory: context.projectDirectory,
      environment: context.environment,
      timeoutMinutes: StepRunner.DEFAULT_AGENT_TIMEOUT_MINUTES,
    });
  }
}
