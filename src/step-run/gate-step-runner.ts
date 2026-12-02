import type { AgentRunOutcome } from "../agent-run/agent-runner.ts";
import type { GithubGateRoundReader } from "../guards/github-gate-round-reader.ts";
import { GateRoundGuard } from "../guards/gate-round-guard.ts";
import type { FactoryEvent } from "../routing/factory-event.ts";
import type { StepRunContext, StepRunner } from "./step-runner.ts";

export interface GateStepRunnerCollaborators {
  readonly stepRunner: StepRunner;
  readonly gateRoundReader: GithubGateRoundReader;
}

export class GateStepRunner {
  private readonly collaborators: GateStepRunnerCollaborators;

  constructor(collaborators: GateStepRunnerCollaborators) {
    this.collaborators = collaborators;
  }

  async run(context: StepRunContext): Promise<AgentRunOutcome> {
    const pullRequestNumber = GateStepRunner.pullRequestNumberOf(context.event);
    if (pullRequestNumber === undefined) return this.collaborators.stepRunner.run("gate", context);
    const failedRounds = await this.collaborators.gateRoundReader.countFailedRounds(pullRequestNumber);
    const gateRound = GateRoundGuard.assess(failedRounds, context.config.caps.maxGateRounds);
    return this.collaborators.stepRunner.run("gate", context, { gateRound });
  }

  private static pullRequestNumberOf(event: FactoryEvent): number | undefined {
    switch (event.kind) {
      case "pr.opened":
      case "checks.completed":
        return event.pullRequest.number;
      case "dispatch":
        return event.pullRequestNumber;
      default:
        return undefined;
    }
  }
}
