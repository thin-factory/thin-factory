import type { CapsConfig } from "../project-config/project-config.ts";
import type { BuildStepName } from "../routing/thin-factory-event.ts";

export interface CapsSnapshot {
  readonly inProgressCount: number;
  readonly fixingCount: number;
  readonly inReviewCount: number;
  readonly buildsStartedToday: number;
  readonly fixBuildsStartedToday: number;
}

export type CapsVerdict = { readonly kind: "within" } | { readonly kind: "idle"; readonly reason: string };

interface CapCount {
  readonly capName: string;
  readonly count: number;
  readonly limit: number;
}

export class CapsGuard {
  private static readonly NO_ISSUES = 0;

  static beforePick(snapshot: CapsSnapshot, caps: CapsConfig, step: BuildStepName): CapsVerdict {
    if (step === "fix") {
      return CapsGuard.firstReached([{ capName: "max_fix_builds_per_day", count: snapshot.fixBuildsStartedToday, limit: caps.maxFixBuildsPerDay }]);
    }
    const snapshotIfEveryInProgressIssueIsOrphaned = { ...snapshot, inProgressCount: CapsGuard.NO_ISSUES };
    return CapsGuard.firstReached(CapsGuard.buildCapCountsOf(snapshotIfEveryInProgressIssueIsOrphaned, caps));
  }

  static afterPick(snapshot: CapsSnapshot, caps: CapsConfig, step: BuildStepName): CapsVerdict {
    if (step === "fix") return CapsGuard.firstReached([{ capName: "max_fixing", count: snapshot.fixingCount, limit: caps.maxFixing }]);
    return CapsGuard.firstReached([{ capName: "max_building", count: snapshot.inProgressCount, limit: caps.maxBuilding }]);
  }

  static beforeClaimingNamedIssue(snapshot: CapsSnapshot, caps: CapsConfig): CapsVerdict {
    return CapsGuard.firstReached(CapsGuard.buildCapCountsOf(snapshot, caps));
  }

  private static buildCapCountsOf(snapshot: CapsSnapshot, caps: CapsConfig): readonly CapCount[] {
    return [
      { capName: "max_in_review", count: snapshot.inReviewCount, limit: caps.maxInReview },
      { capName: "max_builds_per_day", count: snapshot.buildsStartedToday, limit: caps.maxBuildsPerDay },
      { capName: "max_building", count: snapshot.inProgressCount, limit: caps.maxBuilding },
    ];
  }

  private static firstReached(capCounts: readonly CapCount[]): CapsVerdict {
    const reachedCap = capCounts.find((capCount) => capCount.count >= capCount.limit);
    if (reachedCap === undefined) return { kind: "within" };
    return { kind: "idle", reason: `${reachedCap.capName} reached (${String(reachedCap.count)}/${String(reachedCap.limit)})` };
  }
}
