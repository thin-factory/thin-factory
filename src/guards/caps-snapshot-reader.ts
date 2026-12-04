import type { TrackerStatusCounter } from "../tracker/tracker-status-counter.ts";
import type { CapsSnapshot } from "./caps-guard.ts";
import { PickGuard } from "./pick-guard.ts";

export class CapsSnapshotReader {
  private static readonly IN_REVIEW_STATUS = "In Review";

  private readonly statusCounter: TrackerStatusCounter;

  private readonly now: () => Date;

  constructor(statusCounter: TrackerStatusCounter, now: () => Date) {
    this.statusCounter = statusCounter;
    this.now = now;
  }

  async read(): Promise<CapsSnapshot> {
    const inProgressCount = await this.statusCounter.countIssuesIn(PickGuard.IN_PROGRESS_STATUS);
    const fixingCount = await this.statusCounter.countIssuesIn(PickGuard.FIXING_STATUS);
    const buildingCount = inProgressCount + fixingCount;
    const inReviewCount = await this.statusCounter.countIssuesIn(CapsSnapshotReader.IN_REVIEW_STATUS);
    const utcMidnight = CapsSnapshotReader.utcMidnightOf(this.now());
    const movesIntoInProgressToday = await this.statusCounter.countMovesIntoSince(PickGuard.IN_PROGRESS_STATUS, utcMidnight);
    const fixBuildsStartedToday = await this.statusCounter.countMovesIntoSince(PickGuard.FIXING_STATUS, utcMidnight);
    const buildsStartedToday = movesIntoInProgressToday + fixBuildsStartedToday;
    return { buildingCount, fixingCount, inReviewCount, buildsStartedToday, fixBuildsStartedToday };
  }

  private static utcMidnightOf(moment: Date): Date {
    return new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()));
  }
}
