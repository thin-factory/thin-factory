import type { BuildStepName } from "../routing/thin-factory-event.ts";
import type { PickCandidate } from "../tracker/tracker-pick-reader.ts";

export interface PickRejection {
  readonly identifier: string;
  readonly reason: string;
}

interface BuildStepStatuses {
  readonly pickStatus: string;
  readonly claimStatus: string;
}

export interface PickedCandidate {
  readonly candidate: PickCandidate;
  readonly claimStatus: string;
}

export interface PickSelection {
  readonly picked: readonly PickedCandidate[];
  readonly rejections: readonly PickRejection[];
}

export type PickResult =
  | { readonly kind: "picked"; readonly candidate: PickCandidate; readonly claimStatus: string; readonly rejections: readonly PickRejection[] }
  | { readonly kind: "idle"; readonly rejections: readonly PickRejection[] };

export class PickGuard {
  static readonly TODO_STATUS = "Todo";

  static readonly NEEDS_FIX_STATUS = "Needs Fix";

  static readonly IN_PROGRESS_STATUS = "In Progress";

  static readonly FIXING_STATUS = "Fixing";

  static readonly HELD_LABEL = "owner-held";

  private static readonly ONE_SLOT = 1;

  private static readonly STATUSES_OF_STEP: Readonly<Record<BuildStepName, BuildStepStatuses>> = {
    build: { pickStatus: PickGuard.TODO_STATUS, claimStatus: PickGuard.IN_PROGRESS_STATUS },
    fix: { pickStatus: PickGuard.NEEDS_FIX_STATUS, claimStatus: PickGuard.FIXING_STATUS },
  };

  static pickStatusOf(step: BuildStepName): string {
    return PickGuard.STATUSES_OF_STEP[step].pickStatus;
  }

  static firstEligible(candidates: readonly PickCandidate[], step: BuildStepName): PickResult {
    const { picked, rejections } = PickGuard.eligible(candidates, step, PickGuard.ONE_SLOT);
    const [firstPicked] = picked;
    if (firstPicked === undefined) return { kind: "idle", rejections };
    return { kind: "picked", candidate: firstPicked.candidate, claimStatus: firstPicked.claimStatus, rejections };
  }

  static eligible(candidates: readonly PickCandidate[], step: BuildStepName, slotCount: number): PickSelection {
    const { pickStatus, claimStatus } = PickGuard.STATUSES_OF_STEP[step];
    const picked: PickedCandidate[] = [];
    const rejections: PickRejection[] = [];
    for (const candidate of candidates) {
      if (picked.length >= slotCount) break;
      const reason = PickGuard.rejectionReasonOf(candidate, pickStatus);
      if (reason === undefined) picked.push({ candidate, claimStatus });
      else rejections.push({ identifier: candidate.identifier, reason });
    }
    return { picked, rejections };
  }

  private static rejectionReasonOf(candidate: PickCandidate, pickStatus: string): string | undefined {
    if (candidate.statusName !== pickStatus) return `not in ${pickStatus} (${candidate.statusName})`;
    if (candidate.labelNames.includes(PickGuard.HELD_LABEL)) return "held";
    const openBlockers = candidate.blockers.filter((blocker) => !blocker.finished);
    if (openBlockers.length > 0) return `blocked by ${openBlockers.map((blocker) => blocker.identifier).join(", ")}`;
    if (candidate.subIssueCount > 0) return "parent of Sub-Issues";
    return undefined;
  }
}
