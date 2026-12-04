import type { BuildStepName } from "../routing/thin-factory-event.ts";
import type { PickCandidate } from "../tracker/tracker-pick-reader.ts";

export interface PickRejection {
  readonly identifier: string;
  readonly reason: string;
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

  private static readonly CLAIM_STATUS_BY_PICK_STATUS_OF_STEP: Readonly<Record<BuildStepName, ReadonlyMap<string, string>>> = {
    build: new Map([
      [PickGuard.TODO_STATUS, PickGuard.IN_PROGRESS_STATUS],
      [PickGuard.NEEDS_FIX_STATUS, PickGuard.FIXING_STATUS],
    ]),
    fix: new Map([[PickGuard.NEEDS_FIX_STATUS, PickGuard.FIXING_STATUS]]),
  };

  private static readonly PICK_STATUS_OF_STEP: Readonly<Record<BuildStepName, string>> = {
    build: PickGuard.TODO_STATUS,
    fix: PickGuard.NEEDS_FIX_STATUS,
  };

  static pickStatusOf(step: BuildStepName): string {
    return PickGuard.PICK_STATUS_OF_STEP[step];
  }

  static firstEligible(candidates: readonly PickCandidate[], step: BuildStepName): PickResult {
    const claimStatusByPickStatus = PickGuard.CLAIM_STATUS_BY_PICK_STATUS_OF_STEP[step];
    const rejections: PickRejection[] = [];
    for (const candidate of candidates) {
      const claimStatus = claimStatusByPickStatus.get(candidate.statusName);
      if (claimStatus === undefined) {
        rejections.push({ identifier: candidate.identifier, reason: `not in ${PickGuard.pickStatusesInWords(claimStatusByPickStatus)} (${candidate.statusName})` });
        continue;
      }
      const reason = PickGuard.rejectionReasonOf(candidate);
      if (reason === undefined) return { kind: "picked", candidate, claimStatus, rejections };
      rejections.push({ identifier: candidate.identifier, reason });
    }
    return { kind: "idle", rejections };
  }

  private static pickStatusesInWords(claimStatusByPickStatus: ReadonlyMap<string, string>): string {
    return [...claimStatusByPickStatus.keys()].join(" or ");
  }

  private static rejectionReasonOf(candidate: PickCandidate): string | undefined {
    if (candidate.labelNames.includes(PickGuard.HELD_LABEL)) return "held";
    const openBlockers = candidate.blockers.filter((blocker) => !blocker.finished);
    if (openBlockers.length > 0) return `blocked by ${openBlockers.map((blocker) => blocker.identifier).join(", ")}`;
    if (candidate.subIssueCount > 0) return "parent of Sub-Issues";
    return undefined;
  }
}
