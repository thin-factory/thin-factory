import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentRunOutcome } from "../agent-run/agent-runner.ts";
import { CapsGuard } from "../guards/caps-guard.ts";
import type { LinearCapsSnapshotReader } from "../guards/linear-caps-snapshot-reader.ts";
import { PickGuard, type PickRejection } from "../guards/pick-guard.ts";
import type { LinearIssueClaim } from "../tracker/linear/linear-issue-claim.ts";
import type { LinearPickSnapshotReader } from "../tracker/linear/linear-pick-snapshot-reader.ts";
import type { PickCandidate } from "../tracker/tracker-pick-reader.ts";
import { PickFile } from "./pick-file.ts";
import type { StepRunContext, StepRunner } from "./step-runner.ts";

export interface BuildStepRunnerCollaborators {
  readonly stepRunner: StepRunner;
  readonly capsSnapshotReader: LinearCapsSnapshotReader;
  readonly pickSnapshotReader: LinearPickSnapshotReader;
  readonly issueClaim: LinearIssueClaim;
}

export type BuildRunOutcome =
  | { readonly kind: "idle"; readonly reason: string }
  | { readonly kind: "built"; readonly identifier: string; readonly agentOutcome: AgentRunOutcome }
  | { readonly kind: "pick-failed"; readonly agentOutcome: AgentRunOutcome };

export class BuildStepRunner {
  private static readonly PICK_FILE_VARIABLE = "THIN_FACTORY_PICK_FILE";

  private static readonly PICK_FILE_NAME = "pick";

  private static readonly NOT_FOUND_REASON = "not found in the team";

  private readonly collaborators: BuildStepRunnerCollaborators;

  constructor(collaborators: BuildStepRunnerCollaborators) {
    this.collaborators = collaborators;
  }

  async run(context: StepRunContext): Promise<BuildRunOutcome> {
    const capsBeforePick = CapsGuard.beforePick(await this.collaborators.capsSnapshotReader.read(), context.config.caps);
    if (capsBeforePick.kind === "idle") return capsBeforePick;
    const pickDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-pick-"));
    try {
      return await this.runInPickDirectory(context, pickDirectory);
    } finally {
      await rm(pickDirectory, { recursive: true, force: true });
    }
  }

  private async runInPickDirectory(context: StepRunContext, pickDirectory: string): Promise<BuildRunOutcome> {
    const pickFilePath = path.join(pickDirectory, BuildStepRunner.PICK_FILE_NAME);
    const pickContext = { ...context, environment: { ...context.environment, [BuildStepRunner.PICK_FILE_VARIABLE]: pickFilePath } };
    const pickOutcome = await this.collaborators.stepRunner.run("build", pickContext, { buildCall: { section: "pick" } });
    if (pickOutcome.kind !== "succeeded") return { kind: "pick-failed", agentOutcome: pickOutcome };
    const capsAfterPick = CapsGuard.afterPick(await this.collaborators.capsSnapshotReader.read(), context.config.caps);
    if (capsAfterPick.kind === "idle") return capsAfterPick;
    const pickedIdentifiers = await PickFile.read(pickFilePath);
    const candidates = await this.collaborators.pickSnapshotReader.read(pickedIdentifiers);
    const pickResult = PickGuard.firstEligible(candidates);
    if (pickResult.kind === "idle") {
      const rejections = BuildStepRunner.rejectionsInPickOrder(pickedIdentifiers, candidates, pickResult.rejections);
      return { kind: "idle", reason: BuildStepRunner.idleReasonOf(rejections) };
    }
    const { candidate, claimStatus } = pickResult;
    await this.collaborators.issueClaim.moveTo(candidate.issueId, claimStatus);
    const agentOutcome = await this.collaborators.stepRunner.run("build", context, { buildCall: { section: "build", issue: candidate.identifier } });
    return { kind: "built", identifier: candidate.identifier, agentOutcome };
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
