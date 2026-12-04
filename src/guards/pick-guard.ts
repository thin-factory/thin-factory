export interface BlockerSnapshot {
  readonly identifier: string;
  readonly finished: boolean;
}

export interface PickCandidate {
  readonly identifier: string;
  readonly issueId: string;
  readonly statusName: string;
  readonly labelNames: readonly string[];
  readonly blockers: readonly BlockerSnapshot[];
  readonly subIssueCount: number;
}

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

  private static readonly CLAIM_STATUS_BY_PICK_STATUS: ReadonlyMap<string, string> = new Map([
    [PickGuard.TODO_STATUS, PickGuard.IN_PROGRESS_STATUS],
    [PickGuard.NEEDS_FIX_STATUS, PickGuard.FIXING_STATUS],
  ]);

  static firstEligible(candidates: readonly PickCandidate[]): PickResult {
    const rejections: PickRejection[] = [];
    for (const candidate of candidates) {
      const claimStatus = PickGuard.CLAIM_STATUS_BY_PICK_STATUS.get(candidate.statusName);
      if (claimStatus === undefined) {
        rejections.push({ identifier: candidate.identifier, reason: `not in ${PickGuard.pickStatusesInWords()} (${candidate.statusName})` });
        continue;
      }
      const reason = PickGuard.rejectionReasonOf(candidate);
      if (reason === undefined) return { kind: "picked", candidate, claimStatus, rejections };
      rejections.push({ identifier: candidate.identifier, reason });
    }
    return { kind: "idle", rejections };
  }

  private static pickStatusesInWords(): string {
    return [...PickGuard.CLAIM_STATUS_BY_PICK_STATUS.keys()].join(" or ");
  }

  private static rejectionReasonOf(candidate: PickCandidate): string | undefined {
    if (candidate.labelNames.includes(PickGuard.HELD_LABEL)) return "held";
    const openBlockers = candidate.blockers.filter((blocker) => !blocker.finished);
    if (openBlockers.length > 0) return `blocked by ${openBlockers.map((blocker) => blocker.identifier).join(", ")}`;
    if (candidate.subIssueCount > 0) return "parent of Sub-Issues";
    return undefined;
  }
}
