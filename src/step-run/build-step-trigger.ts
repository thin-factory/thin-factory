import type { StepStartRequest } from "../entries/step-starter.ts";
import { CapsGuard } from "../guards/caps-guard.ts";
import type { CapsSnapshotReader } from "../guards/caps-snapshot-reader.ts";
import { PickGuard } from "../guards/pick-guard.ts";
import type { ProjectConfig } from "../project-config/project-config.ts";
import type { TrackerStatusCounter } from "../tracker/tracker-status-counter.ts";

export type BuildTriggerDecision = { readonly kind: "none-due" } | { readonly kind: "waiting"; readonly reason: string } | { readonly kind: "start" };

export interface BuildStepTriggerCollaborators {
  readonly capsSnapshotReader: CapsSnapshotReader;
  readonly statusCounter: TrackerStatusCounter;
}

export class BuildStepTrigger {
  private static readonly BUILD_STEP = "build";

  private static readonly CONTINUOUS_STRATEGY = "continuous";

  private readonly collaborators: BuildStepTriggerCollaborators;

  constructor(collaborators: BuildStepTriggerCollaborators) {
    this.collaborators = collaborators;
  }

  static startsBuildsBetweenTicks(config: ProjectConfig): boolean {
    return config.buildStrategy === BuildStepTrigger.CONTINUOUS_STRATEGY;
  }

  static startRequestsOf(decision: BuildTriggerDecision): readonly StepStartRequest[] {
    if (decision.kind !== "start") return [];
    return [{ step: BuildStepTrigger.BUILD_STEP, buildStrategy: BuildStepTrigger.CONTINUOUS_STRATEGY }];
  }

  async decide(config: ProjectConfig): Promise<BuildTriggerDecision> {
    if (!BuildStepTrigger.startsBuildsBetweenTicks(config)) return { kind: "none-due" };
    const todoCount = await this.collaborators.statusCounter.countIssuesIn(PickGuard.TODO_STATUS);
    if (todoCount === 0) return { kind: "none-due" };
    const capsVerdict = CapsGuard.afterPick(await this.collaborators.capsSnapshotReader.read(), config.caps, BuildStepTrigger.BUILD_STEP);
    if (capsVerdict.kind === "idle") return { kind: "waiting", reason: capsVerdict.reason };
    return { kind: "start" };
  }
}
