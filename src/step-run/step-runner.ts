import type { AgentRunner, AgentRunOutcome } from "../agent-run/agent-runner.ts";
import { KitPrompt } from "../agent-run/kit-prompt.ts";
import type { ProjectConfig } from "../project-config/project-config.ts";
import type { FactoryEvent, StepName } from "../routing/factory-event.ts";

export interface StepRunContext {
  readonly event: FactoryEvent;
  readonly projectDirectory: string;
  readonly factoryDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly config: ProjectConfig;
}

export class StepRunner {
  private static readonly TRACKER_PROVIDER = "linear";

  private readonly agentRunner: AgentRunner;

  constructor(agentRunner: AgentRunner) {
    this.agentRunner = agentRunner;
  }

  async run(step: StepName, context: StepRunContext): Promise<AgentRunOutcome> {
    const prompt = await KitPrompt.compose(
      step,
      { factoryDirectory: context.factoryDirectory, projectDirectory: context.projectDirectory, trackerProvider: StepRunner.TRACKER_PROVIDER },
      { event: context.event, statusLines: context.config.statusLines },
    );
    return this.agentRunner.run({
      selection: context.config.harness.harnessFor(step),
      prompt,
      projectDirectory: context.projectDirectory,
      environment: context.environment,
      timeoutMinutes: context.config.agentTimeoutMinutes,
    });
  }
}
