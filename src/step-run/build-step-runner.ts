import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentRunOutcome } from "../agent-run/agent-runner.ts";
import { CapsGuard, type CapsSnapshot } from "../guards/caps-guard.ts";
import type { CapsSnapshotReader } from "../guards/caps-snapshot-reader.ts";
import { PickGuard, type PickedCandidate, type PickRejection } from "../guards/pick-guard.ts";
import type { CapsConfig } from "../project-config/project-config.ts";
import type { BuildStepName, ThinFactoryEvent } from "../routing/thin-factory-event.ts";
import type { TrackerIssueClaim } from "../tracker/tracker-issue-claim.ts";
import type { PickCandidate, TrackerPickReader } from "../tracker/tracker-pick-reader.ts";
import type { TrackerStatusCounter } from "../tracker/tracker-status-counter.ts";
import { BuildStepTrigger } from "./build-step-trigger.ts";
import { PickFile } from "./pick-file.ts";
import type { StepRunContext, StepRunner } from "./step-runner.ts";

export interface BuildStepRunnerCollaborators {
  readonly stepRunner: StepRunner;
  readonly capsSnapshotReader: CapsSnapshotReader;
  readonly statusCounter: TrackerStatusCounter;
  readonly pickReader: TrackerPickReader;
  readonly issueClaim: TrackerIssueClaim;
}

export type ClaimedBuilds = "built-here" | "started-separately";

export type BuildRunOutcome =
  | { readonly kind: "idle"; readonly reason: string }
  | { readonly kind: "built"; readonly identifier: string; readonly agentOutcome: AgentRunOutcome }
  | { readonly kind: "claimed"; readonly identifiers: readonly string[] }
  | { readonly kind: "claim-failed"; readonly claimedIdentifiers: readonly string[]; readonly failedIdentifier: string; readonly reason: string }
  | { readonly kind: "pick-failed"; readonly agentOutcome: AgentRunOutcome };

interface PickRun {
  readonly pickDirectory: string;
  readonly buildsClaimedIssueHere: boolean;
}

export class BuildStepRunner {
  private static readonly PICK_FILE_VARIABLE = "THIN_FACTORY_PICK_FILE";

  private static readonly PICK_FILE_NAME = "pick";

  private static readonly NOT_FOUND_REASON = "not found in the Tracker";

  private static readonly NOTHING_TO_FIX_REASON = "nothing in Needs Fix or Fixing";

  private static readonly ONE_SLOT = 1;

  private static readonly SCHEDULED_STRATEGY_REASON = "build_strategy is scheduled";

  private readonly collaborators: BuildStepRunnerCollaborators;

  constructor(collaborators: BuildStepRunnerCollaborators) {
    this.collaborators = collaborators;
  }

  async run(context: StepRunContext, step: BuildStepName, claimedBuilds: ClaimedBuilds): Promise<BuildRunOutcome> {
    const namedIssue = BuildStepRunner.namedIssueOf(context.event, step);
    if (namedIssue !== undefined) return this.runNamedIssue(context, namedIssue);
    const isPickRunStartedBetweenTicks = step === "build" && BuildStepRunner.wasStartedBetweenTicks(context.event);
    const isPickRunNoLongerDue = isPickRunStartedBetweenTicks && !BuildStepTrigger.startsBuildsBetweenTicks(context.config);
    if (isPickRunNoLongerDue) return { kind: "idle", reason: BuildStepRunner.SCHEDULED_STRATEGY_REASON };
    const buildsClaimedIssueHere = claimedBuilds === "built-here" || step === "fix";
    return this.runPicked(context, step, buildsClaimedIssueHere);
  }

  private static wasStartedBetweenTicks(event: ThinFactoryEvent): boolean {
    return event.kind === "dispatch" && event.buildStrategy === "continuous";
  }

  private async runNamedIssue(context: StepRunContext, identifier: string): Promise<BuildRunOutcome> {
    const [candidate] = await this.collaborators.pickReader.read([identifier]);
    if (candidate === undefined) return { kind: "idle", reason: `${identifier} ${BuildStepRunner.NOT_FOUND_REASON}` };
    if (candidate.statusName === PickGuard.IN_PROGRESS_STATUS) return this.buildClaimedIssue(context, "build", candidate.identifier);
    if (candidate.statusName === PickGuard.TODO_STATUS) return this.claimAndBuild(context, candidate);
    return { kind: "idle", reason: `${candidate.identifier} not in ${PickGuard.TODO_STATUS} or ${PickGuard.IN_PROGRESS_STATUS} (${candidate.statusName})` };
  }

  private async claimAndBuild(context: StepRunContext, candidate: PickCandidate): Promise<BuildRunOutcome> {
    const capsVerdict = CapsGuard.beforeClaimingNamedIssue(await this.collaborators.capsSnapshotReader.read(), context.config.caps);
    if (capsVerdict.kind === "idle") return capsVerdict;
    const pickResult = PickGuard.firstEligible([candidate], "build");
    if (pickResult.kind === "idle") return { kind: "idle", reason: BuildStepRunner.idleReasonOf(pickResult.rejections) };
    await this.collaborators.issueClaim.moveTo(candidate.issueId, pickResult.claimStatus);
    return this.buildClaimedIssue(context, "build", candidate.identifier);
  }

  private async runPicked(context: StepRunContext, step: BuildStepName, buildsClaimedIssueHere: boolean): Promise<BuildRunOutcome> {
    const capsSnapshot = await this.collaborators.capsSnapshotReader.read();
    const capsBeforePick = CapsGuard.beforePick(capsSnapshot, context.config.caps, step);
    if (capsBeforePick.kind === "idle") return capsBeforePick;
    const isFixStepWithNothingToFix = step === "fix" && BuildStepRunner.nothingToFix(await this.countNeedsFix(), capsSnapshot.fixingCount);
    if (isFixStepWithNothingToFix) return { kind: "idle", reason: BuildStepRunner.NOTHING_TO_FIX_REASON };
    const pickDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-pick-"));
    try {
      return await this.runInPickDirectory(context, step, { pickDirectory, buildsClaimedIssueHere });
    } finally {
      await rm(pickDirectory, { recursive: true, force: true });
    }
  }

  private async runInPickDirectory(context: StepRunContext, step: BuildStepName, pickRun: PickRun): Promise<BuildRunOutcome> {
    const pickFilePath = path.join(pickRun.pickDirectory, BuildStepRunner.PICK_FILE_NAME);
    const pickContext = { ...context, environment: { ...context.environment, [BuildStepRunner.PICK_FILE_VARIABLE]: pickFilePath } };
    const pickOutcome = await this.collaborators.stepRunner.run(step, pickContext, { buildCall: { section: "pick", pickStatus: PickGuard.pickStatusOf(step) } });
    if (pickOutcome.kind !== "succeeded") return { kind: "pick-failed", agentOutcome: pickOutcome };
    const capsSnapshot = await this.collaborators.capsSnapshotReader.read();
    const capsAfterPick = CapsGuard.afterPick(capsSnapshot, context.config.caps, step);
    if (capsAfterPick.kind === "idle") return capsAfterPick;
    const pickedIdentifiers = await PickFile.read(pickFilePath);
    const candidates = await this.collaborators.pickReader.read(pickedIdentifiers);
    const slotCount = BuildStepRunner.slotCountOf(pickRun.buildsClaimedIssueHere, capsSnapshot, context.config.caps);
    const { picked, rejections } = PickGuard.eligible(candidates, step, slotCount);
    const [firstPicked] = picked;
    if (firstPicked === undefined) {
      const rejectionsInPickOrder = BuildStepRunner.rejectionsInPickOrder(pickedIdentifiers, candidates, rejections);
      return { kind: "idle", reason: BuildStepRunner.idleReasonOf(rejectionsInPickOrder) };
    }
    if (!pickRun.buildsClaimedIssueHere) return this.claimToStartSeparately(picked);
    await this.collaborators.issueClaim.moveTo(firstPicked.candidate.issueId, firstPicked.claimStatus);
    return this.buildClaimedIssue(context, step, firstPicked.candidate.identifier);
  }

  private static slotCountOf(buildsClaimedIssueHere: boolean, capsSnapshot: CapsSnapshot, caps: CapsConfig): number {
    if (buildsClaimedIssueHere) return BuildStepRunner.ONE_SLOT;
    return CapsGuard.freeBuildSlots(capsSnapshot, caps);
  }

  private async claimToStartSeparately(picked: readonly PickedCandidate[]): Promise<BuildRunOutcome> {
    const claimedIdentifiers: string[] = [];
    for (const { candidate, claimStatus } of picked) {
      try {
        await this.collaborators.issueClaim.moveTo(candidate.issueId, claimStatus);
      } catch (error) {
        if (claimedIdentifiers.length === 0) throw error;
        return { kind: "claim-failed", claimedIdentifiers, failedIdentifier: candidate.identifier, reason: BuildStepRunner.messageOf(error) };
      }
      claimedIdentifiers.push(candidate.identifier);
    }
    return { kind: "claimed", identifiers: claimedIdentifiers };
  }

  private static messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }

  private async buildClaimedIssue(context: StepRunContext, step: BuildStepName, identifier: string): Promise<BuildRunOutcome> {
    const agentOutcome = await this.collaborators.stepRunner.run(step, context, { buildCall: { section: "build", issue: identifier } });
    return { kind: "built", identifier, agentOutcome };
  }

  private static namedIssueOf(event: ThinFactoryEvent, step: BuildStepName): string | undefined {
    if (step !== "build" || event.kind !== "dispatch") return undefined;
    return event.issue;
  }

  private countNeedsFix(): Promise<number> {
    return this.collaborators.statusCounter.countIssuesIn(PickGuard.NEEDS_FIX_STATUS);
  }

  private static nothingToFix(needsFixCount: number, fixingCount: number): boolean {
    return needsFixCount === 0 && fixingCount === 0;
  }

  private static rejectionsInPickOrder(
    pickedIdentifiers: readonly string[],
    candidates: readonly PickCandidate[],
    guardRejections: readonly PickRejection[],
  ): PickRejection[] {
    return pickedIdentifiers.flatMap((identifier) => {
      const guardRejection = guardRejections.find((rejection) => rejection.identifier === identifier);
      if (guardRejection !== undefined) return [guardRejection];
      const isFound = candidates.some((candidate) => candidate.identifier === identifier);
      if (isFound) return [];
      return [{ identifier, reason: BuildStepRunner.NOT_FOUND_REASON }];
    });
  }

  private static idleReasonOf(rejections: readonly PickRejection[]): string {
    if (rejections.length === 0) return "nothing picked";
    const rejectionDescriptions = rejections.map((rejection) => `${rejection.identifier} ${rejection.reason}`);
    return `no eligible pick (${rejectionDescriptions.join(", ")})`;
  }
}
