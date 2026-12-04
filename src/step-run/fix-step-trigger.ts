import type { StepStarter, StepStartRequest } from "../entries/step-starter.ts";
import { PickGuard } from "../guards/pick-guard.ts";
import { ThinFactoryBranch } from "../routing/thin-factory-branch.ts";
import type { ThinFactoryEvent } from "../routing/thin-factory-event.ts";
import type { TrackerIssueStatusReader } from "../tracker/tracker-issue-status-reader.ts";
import type { StepRunContext } from "./step-runner.ts";

export type FixTriggerDecision = { readonly kind: "start"; readonly issue?: string };

export interface FixStepTriggerCollaborators {
  readonly issueStatusReader: TrackerIssueStatusReader;
  readonly stepStarter: StepStarter;
}

export class FixStepTrigger {
  private static readonly FIX_STEP = "fix";

  private readonly collaborators: FixStepTriggerCollaborators;

  constructor(collaborators: FixStepTriggerCollaborators) {
    this.collaborators = collaborators;
  }

  async trigger(context: StepRunContext): Promise<FixTriggerDecision> {
    const decision = await this.decide(context);
    await this.collaborators.stepStarter.start(FixStepTrigger.startRequestOf(decision));
    return decision;
  }

  private async decide(context: StepRunContext): Promise<FixTriggerDecision> {
    const issue = await this.needsFixIssueOf(context.event);
    if (issue === undefined) return { kind: "start" };
    return { kind: "start", issue };
  }

  private static startRequestOf(decision: FixTriggerDecision): StepStartRequest {
    if (decision.issue === undefined) return { step: FixStepTrigger.FIX_STEP };
    return { step: FixStepTrigger.FIX_STEP, issue: decision.issue };
  }

  private async needsFixIssueOf(event: ThinFactoryEvent): Promise<string | undefined> {
    if (!("pullRequest" in event)) return undefined;
    const identifier = ThinFactoryBranch.issueIdentifierOf(event.pullRequest.branch);
    if (identifier === undefined) return undefined;
    const status = await this.collaborators.issueStatusReader.statusOf(identifier);
    if (status !== PickGuard.NEEDS_FIX_STATUS) return undefined;
    return identifier;
  }
}
