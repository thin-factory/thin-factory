import type { AgentRunOutcome } from "../agent-run/agent-runner.ts";
import type { GithubGateRoundReader } from "../guards/github-gate-round-reader.ts";
import type { GithubPullRequestHeadReader, GateHeadFacts } from "../guards/github-pull-request-head-reader.ts";
import { GateRoundGuard } from "../guards/gate-round-guard.ts";
import type { ThinFactoryEvent } from "../routing/thin-factory-event.ts";
import type { LinearIssueStatusReader } from "../tracker/linear/linear-issue-status-reader.ts";
import type { StepRunContext, StepRunner } from "./step-runner.ts";

export interface GateStepRunnerCollaborators {
  readonly stepRunner: StepRunner;
  readonly gateRoundReader: GithubGateRoundReader;
  readonly pullRequestHeadReader: GithubPullRequestHeadReader;
  readonly issueStatusReader: LinearIssueStatusReader;
}

type GateHold = { readonly kind: "waiting"; readonly reason: string } | { readonly kind: "skipped"; readonly reason: string };

export type GateRunOutcome = AgentRunOutcome | GateHold;

export class GateStepRunner {
  private static readonly SHORT_SHA_LENGTH = 7;

  private static readonly THIN_FACTORY_BRANCH_PREFIX = "thin-factory/";

  private static readonly IN_REVIEW_STATUS = "In Review";

  private readonly collaborators: GateStepRunnerCollaborators;

  constructor(collaborators: GateStepRunnerCollaborators) {
    this.collaborators = collaborators;
  }

  async run(context: StepRunContext): Promise<GateRunOutcome> {
    const pullRequestNumber = GateStepRunner.pullRequestNumberOf(context.event);
    if (pullRequestNumber === undefined) return this.collaborators.stepRunner.run("gate", context);
    const head = await this.collaborators.pullRequestHeadReader.read(pullRequestNumber, context.config.ciWorkflows);
    const hold = await this.holdOf(head, context.event);
    if (hold !== undefined) return hold;
    const failedRounds = await this.collaborators.gateRoundReader.countFailedRounds(pullRequestNumber);
    const gateRound = GateRoundGuard.assess(failedRounds, context.config.caps.maxGateRounds);
    return this.collaborators.stepRunner.run("gate", context, { gateRound, checkedHead: head.sha });
  }

  private async holdOf(head: GateHeadFacts, event: ThinFactoryEvent): Promise<GateHold | undefined> {
    const shortSha = head.sha.slice(0, GateStepRunner.SHORT_SHA_LENGTH);
    if (head.unfinishedWorkflows.length > 0) return { kind: "waiting", reason: `CI not finished on ${shortSha} (${head.unfinishedWorkflows.join(", ")})` };
    const isOwnerDispatch = event.kind === "dispatch";
    if (head.hasGateResultAfterChecks && !isOwnerDispatch) return { kind: "skipped", reason: `${shortSha} already judged` };
    const identifier = GateStepRunner.issueIdentifierOf(head.branch);
    if (identifier === undefined) return { kind: "skipped", reason: `${head.branch} is not a Thin Factory branch` };
    const status = await this.collaborators.issueStatusReader.statusOf(identifier);
    if (status !== GateStepRunner.IN_REVIEW_STATUS) return { kind: "skipped", reason: `${identifier} is ${status}, not ${GateStepRunner.IN_REVIEW_STATUS}` };
    return undefined;
  }

  private static issueIdentifierOf(branch: string): string | undefined {
    const isThinFactoryBranch = branch.startsWith(GateStepRunner.THIN_FACTORY_BRANCH_PREFIX) && branch.length > GateStepRunner.THIN_FACTORY_BRANCH_PREFIX.length;
    if (!isThinFactoryBranch) return undefined;
    return branch.slice(GateStepRunner.THIN_FACTORY_BRANCH_PREFIX.length);
  }

  private static pullRequestNumberOf(event: ThinFactoryEvent): number | undefined {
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
