import type { TrackerStatusCounter } from "../tracker/tracker-status-counter.ts";
import type { CapsSnapshot } from "./caps-guard.ts";
import { PickGuard } from "./pick-guard.ts";

export class CapsSnapshotReader {
  private static readonly IN_REVIEW_STATUS = "In Review";

  private static readonly RUNNING_BUILD_STATUSES: readonly string[] = [PickGuard.IN_PROGRESS_STATUS, PickGuard.FIXING_STATUS];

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
    const buildsStartedToday = await CapsSnapshotReader.sumOverRunningBuildStatuses((status) => this.statusCounter.countMovesIntoSince(status, utcMidnight));
    return { buildingCount, fixingCount, inReviewCount, buildsStartedToday };
  }

  private static async sumOverRunningBuildStatuses(countOf: (status: string) => Promise<number>): Promise<number> {
    let sum = 0;
    for (const status of CapsSnapshotReader.RUNNING_BUILD_STATUSES) sum += await countOf(status);
    return sum;
  }

  private static utcMidnightOf(moment: Date): Date {
    return new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()));
  }
}
