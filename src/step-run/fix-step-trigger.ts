import type { PullRequestStatusLineWriter } from "../code-host/pull-request-status-line-writer.ts";
import type { StepStarter, StepStartRequest } from "../entries/step-starter.ts";
import { CapsGuard } from "../guards/caps-guard.ts";
import type { CapsSnapshotReader } from "../guards/caps-snapshot-reader.ts";
import { PickGuard } from "../guards/pick-guard.ts";
import { ThinFactoryBranch } from "../routing/thin-factory-branch.ts";
import type { ThinFactoryEvent } from "../routing/thin-factory-event.ts";
import type { TrackerIssueStatusReader } from "../tracker/tracker-issue-status-reader.ts";
import type { TrackerStatusCounter } from "../tracker/tracker-status-counter.ts";
import type { StepRunContext } from "./step-runner.ts";

export interface WaitingIssue {
  readonly identifier: string;
  readonly pullRequestNumber: number;
}

export type FixTriggerDecision =
  | { readonly kind: "none-due" }
  | { readonly kind: "off" }
  | { readonly kind: "waiting"; readonly reason: string; readonly waitingIssue?: WaitingIssue }
  | { readonly kind: "start"; readonly issue?: string };

type FixStartDecision = Extract<FixTriggerDecision, { readonly kind: "start" }>;

type FixWaitingDecision = Extract<FixTriggerDecision, { readonly kind: "waiting" }>;

export interface FixStepTriggerCollaborators {
  readonly capsSnapshotReader: CapsSnapshotReader;
  readonly statusCounter: TrackerStatusCounter;
  readonly issueStatusReader: TrackerIssueStatusReader;
  readonly stepStarter: StepStarter;
  readonly statusLineWriter: PullRequestStatusLineWriter | undefined;
}

export class FixStepTrigger {
  private static readonly FIX_STEP = "fix";

  private readonly collaborators: FixStepTriggerCollaborators;

  constructor(collaborators: FixStepTriggerCollaborators) {
    this.collaborators = collaborators;
  }

  async trigger(context: StepRunContext): Promise<FixTriggerDecision> {
    const decision = await this.decide(context);
    if (decision.kind === "start") await this.collaborators.stepStarter.start([FixStepTrigger.startRequestOf(decision)]);
    if (decision.kind === "waiting") await this.writeWaitingLine(decision, context);
    return decision;
  }

  private async decide(context: StepRunContext): Promise<FixTriggerDecision> {
    const needsFixCount = await this.collaborators.statusCounter.countIssuesIn(PickGuard.NEEDS_FIX_STATUS);
    if (needsFixCount === 0) return { kind: "none-due" };
    const areAutomaticFixesOff = context.config.caps.maxFixBuildsPerDay === 0;
    if (areAutomaticFixesOff) return { kind: "off" };
    const fixCapsVerdict = CapsGuard.beforePick(await this.collaborators.capsSnapshotReader.read(), context.config.caps, FixStepTrigger.FIX_STEP);
    const needsFixIssue = await this.needsFixIssueOf(context.event);
    if (fixCapsVerdict.kind === "idle") return FixStepTrigger.waitingDecisionOf(fixCapsVerdict.reason, needsFixIssue);
    if (needsFixIssue === undefined) return { kind: "start" };
    return { kind: "start", issue: needsFixIssue.identifier };
  }

  private async writeWaitingLine(decision: FixWaitingDecision, context: StepRunContext): Promise<void> {
    if (!context.config.statusLines) return;
    const { statusLineWriter } = this.collaborators;
    if (statusLineWriter === undefined) return;
    if (decision.waitingIssue === undefined) return;
    await statusLineWriter.write(decision.waitingIssue.pullRequestNumber, FixStepTrigger.waitingLineOf(decision.reason));
  }

  private static waitingLineOf(reason: string): string {
    return `Thin Factory · Fix Build waiting: ${reason}, resumes after 00:00 UTC`;
  }

  private static waitingDecisionOf(reason: string, waitingIssue: WaitingIssue | undefined): FixWaitingDecision {
    if (waitingIssue === undefined) return { kind: "waiting", reason };
    return { kind: "waiting", reason, waitingIssue };
  }

  private static startRequestOf(decision: FixStartDecision): StepStartRequest {
    if (decision.issue === undefined) return { step: FixStepTrigger.FIX_STEP };
    return { step: FixStepTrigger.FIX_STEP, issue: decision.issue };
  }

  private async needsFixIssueOf(event: ThinFactoryEvent): Promise<WaitingIssue | undefined> {
    if (!("pullRequest" in event)) return undefined;
    const identifier = ThinFactoryBranch.issueIdentifierOf(event.pullRequest.branch);
    if (identifier === undefined) return undefined;
    const status = await this.collaborators.issueStatusReader.statusOf(identifier);
    if (status !== PickGuard.NEEDS_FIX_STATUS) return undefined;
    return { identifier, pullRequestNumber: event.pullRequest.number };
  }
}
