import type { AgentRunner, AgentRunOutcome } from "../agent-run/agent-runner.ts";
import { KitPrompt, type StepCallFacts } from "../agent-run/kit-prompt.ts";
import type { ProjectConfig } from "../project-config/project-config.ts";
import type { ThinFactoryEvent, StepName } from "../routing/thin-factory-event.ts";

export interface StepRunContext {
  readonly event: ThinFactoryEvent;
  readonly projectDirectory: string;
  readonly thinFactoryDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly config: ProjectConfig;
}

export class StepRunner {
  private static readonly TRACKER_PROVIDER = "linear";

  private static readonly CODE_HOST_PROVIDER = "github";

  private readonly agentRunner: AgentRunner;

  constructor(agentRunner: AgentRunner) {
    this.agentRunner = agentRunner;
  }

  async run(step: StepName, context: StepRunContext, callFacts: StepCallFacts = {}): Promise<AgentRunOutcome> {
    const facts = { event: context.event, statusLines: context.config.statusLines, ...callFacts };
    const prompt = await KitPrompt.compose(
      step,
      {
        thinFactoryDirectory: context.thinFactoryDirectory,
        projectDirectory: context.projectDirectory,
        trackerProvider: StepRunner.TRACKER_PROVIDER,
        codeHostProvider: StepRunner.CODE_HOST_PROVIDER,
      },
      facts,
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
