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

export type PickResult =
  | { readonly kind: "picked"; readonly candidate: PickCandidate; readonly claimStatus: string; readonly rejections: readonly PickRejection[] }
  | { readonly kind: "idle"; readonly rejections: readonly PickRejection[] };

export class PickGuard {
  static readonly TODO_STATUS = "Todo";

  static readonly NEEDS_FIX_STATUS = "Needs Fix";

  static readonly IN_PROGRESS_STATUS = "In Progress";

  static readonly FIXING_STATUS = "Fixing";

  static readonly HELD_LABEL = "owner-held";

  private static readonly STATUSES_OF_STEP: Readonly<Record<BuildStepName, BuildStepStatuses>> = {
    build: { pickStatus: PickGuard.TODO_STATUS, claimStatus: PickGuard.IN_PROGRESS_STATUS },
    fix: { pickStatus: PickGuard.NEEDS_FIX_STATUS, claimStatus: PickGuard.FIXING_STATUS },
  };

  static pickStatusOf(step: BuildStepName): string {
    return PickGuard.STATUSES_OF_STEP[step].pickStatus;
  }

  static firstEligible(candidates: readonly PickCandidate[], step: BuildStepName): PickResult {
    const { pickStatus, claimStatus } = PickGuard.STATUSES_OF_STEP[step];
    const rejections: PickRejection[] = [];
    for (const candidate of candidates) {
      if (candidate.statusName !== pickStatus) {
        rejections.push({ identifier: candidate.identifier, reason: `not in ${pickStatus} (${candidate.statusName})` });
        continue;
      }
      const reason = PickGuard.rejectionReasonOf(candidate);
      if (reason === undefined) return { kind: "picked", candidate, claimStatus, rejections };
      rejections.push({ identifier: candidate.identifier, reason });
    }
    return { kind: "idle", rejections };
  }

  private static rejectionReasonOf(candidate: PickCandidate): string | undefined {
    if (candidate.labelNames.includes(PickGuard.HELD_LABEL)) return "held";
    const openBlockers = candidate.blockers.filter((blocker) => !blocker.finished);
    if (openBlockers.length > 0) return `blocked by ${openBlockers.map((blocker) => blocker.identifier).join(", ")}`;
    if (candidate.subIssueCount > 0) return "parent of Sub-Issues";
    return undefined;
  }
}
