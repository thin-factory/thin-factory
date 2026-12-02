export interface PickCandidate {
  readonly identifier: string;
  readonly issueId: string;
  readonly statusName: string;
}

export interface PickRejection {
  readonly identifier: string;
  readonly reason: string;
}

export type PickResult =
  | { readonly kind: "picked"; readonly candidate: PickCandidate; readonly rejections: readonly PickRejection[] }
  | { readonly kind: "idle"; readonly rejections: readonly PickRejection[] };

export class PickGuard {
  static readonly READY_STATUS = "Ready";

  static firstEligible(candidates: readonly PickCandidate[]): PickResult {
    const rejections: PickRejection[] = [];
    for (const candidate of candidates) {
      const reason = PickGuard.rejectionReasonOf(candidate);
      if (reason === undefined) return { kind: "picked", candidate, rejections };
      rejections.push({ identifier: candidate.identifier, reason });
    }
    return { kind: "idle", rejections };
  }

  private static rejectionReasonOf(candidate: PickCandidate): string | undefined {
    if (candidate.statusName !== PickGuard.READY_STATUS) return `not ready (${candidate.statusName})`;
    return undefined;
  }
}
