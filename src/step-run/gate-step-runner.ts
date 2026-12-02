import type { AgentRunOutcome } from "../agent-run/agent-runner.ts";
import type { GithubGateRoundReader } from "../guards/github-gate-round-reader.ts";
import type { GithubPullRequestHeadReader } from "../guards/github-pull-request-head-reader.ts";
import { GateRoundGuard } from "../guards/gate-round-guard.ts";
import type { FactoryEvent } from "../routing/factory-event.ts";
import type { StepRunContext, StepRunner } from "./step-runner.ts";

export interface GateStepRunnerCollaborators {
  readonly stepRunner: StepRunner;
  readonly gateRoundReader: GithubGateRoundReader;
  readonly pullRequestHeadReader: GithubPullRequestHeadReader;
}

export type GateRunOutcome =
  | AgentRunOutcome
  | { readonly kind: "waiting"; readonly reason: string }
  | { readonly kind: "skipped"; readonly reason: string };

export class GateStepRunner {
  private static readonly SHORT_SHA_LENGTH = 7;

  private readonly collaborators: GateStepRunnerCollaborators;

  constructor(collaborators: GateStepRunnerCollaborators) {
    this.collaborators = collaborators;
  }

  async run(context: StepRunContext): Promise<GateRunOutcome> {
    const pullRequestNumber = GateStepRunner.pullRequestNumberOf(context.event);
    if (pullRequestNumber === undefined) return this.collaborators.stepRunner.run("gate", context);
    const head = await this.collaborators.pullRequestHeadReader.read(pullRequestNumber, context.config.ciWorkflows);
    const shortSha = head.sha.slice(0, GateStepRunner.SHORT_SHA_LENGTH);
    if (head.unfinishedWorkflows.length > 0) return { kind: "waiting", reason: `CI not finished on ${shortSha} (${head.unfinishedWorkflows.join(", ")})` };
    const isOwnerDispatch = context.event.kind === "dispatch";
    if (head.hasGateResultAfterChecks && !isOwnerDispatch) return { kind: "skipped", reason: `${shortSha} already judged` };
    const failedRounds = await this.collaborators.gateRoundReader.countFailedRounds(pullRequestNumber);
    const gateRound = GateRoundGuard.assess(failedRounds, context.config.caps.maxGateRounds);
    return this.collaborators.stepRunner.run("gate", context, { gateRound, checkedHead: head.sha });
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
