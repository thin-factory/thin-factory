import type { StepStarter, StepStartRequest } from "../entries/step-starter.ts";
import { CapsGuard } from "../guards/caps-guard.ts";
import type { CapsSnapshotReader } from "../guards/caps-snapshot-reader.ts";
import { PickGuard } from "../guards/pick-guard.ts";
import { ThinFactoryBranch } from "../routing/thin-factory-branch.ts";
import type { ThinFactoryEvent } from "../routing/thin-factory-event.ts";
import type { TrackerIssueStatusReader } from "../tracker/tracker-issue-status-reader.ts";
import type { TrackerStatusCounter } from "../tracker/tracker-status-counter.ts";
import type { StepRunContext } from "./step-runner.ts";

export type FixTriggerDecision =
  | { readonly kind: "none-due" }
  | { readonly kind: "off" }
  | { readonly kind: "waiting"; readonly reason: string }
  | { readonly kind: "start"; readonly issue?: string };

type FixStartDecision = Extract<FixTriggerDecision, { readonly kind: "start" }>;

export interface FixStepTriggerCollaborators {
  readonly capsSnapshotReader: CapsSnapshotReader;
  readonly statusCounter: TrackerStatusCounter;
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
    if (decision.kind === "start") await this.collaborators.stepStarter.start(FixStepTrigger.startRequestOf(decision));
    return decision;
  }

  private async decide(context: StepRunContext): Promise<FixTriggerDecision> {
    const needsFixCount = await this.collaborators.statusCounter.countIssuesIn(PickGuard.NEEDS_FIX_STATUS);
    if (needsFixCount === 0) return { kind: "none-due" };
    const areAutomaticFixesOff = context.config.caps.maxFixBuildsPerDay === 0;
    if (areAutomaticFixesOff) return { kind: "off" };
    const fixCapsVerdict = CapsGuard.beforePick(await this.collaborators.capsSnapshotReader.read(), context.config.caps, FixStepTrigger.FIX_STEP);
    if (fixCapsVerdict.kind === "idle") return { kind: "waiting", reason: fixCapsVerdict.reason };
    const issue = await this.needsFixIssueOf(context.event);
    if (issue === undefined) return { kind: "start" };
    return { kind: "start", issue };
  }

  private static startRequestOf(decision: FixStartDecision): StepStartRequest {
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
