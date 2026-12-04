import { z } from "zod";
import type { CapsSnapshot } from "./caps-guard.ts";
import type { LinearGuardClient } from "../tracker/linear/linear-guard-client.ts";
import { PickGuard } from "./pick-guard.ts";

export interface LinearCapsSnapshotReaderOptions {
  readonly client: LinearGuardClient;
  readonly team: string;
  readonly now: () => Date;
}

interface IssuePage<TIssue> {
  readonly issues: { readonly nodes: TIssue[]; readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null } };
}

export class LinearCapsSnapshotReader {
  static readonly ISSUE_PAGE_SIZE = 50;

  static readonly HISTORY_PAGE_SIZE = 50;

  private static readonly IN_REVIEW_STATUS = "In Review";

  private static readonly RUNNING_BUILD_STATUSES: readonly string[] = [PickGuard.IN_PROGRESS_STATUS, PickGuard.FIXING_STATUS];

  private static readonly ISSUES_BY_STATUS_QUERY_FILE = "issues-by-status.graphql";

  private static readonly BUILDS_STARTED_TODAY_QUERY_FILE = "builds-started-today.graphql";

  private static readonly HISTORY_ENTRY_SCHEMA = z.object({ createdAt: z.iso.datetime(), toState: z.object({ name: z.string() }).nullable() });

  private static readonly UPDATED_ISSUE_SCHEMA = z.object({ history: z.object({ nodes: z.array(LinearCapsSnapshotReader.HISTORY_ENTRY_SCHEMA) }) });

  private readonly options: LinearCapsSnapshotReaderOptions;

  constructor(options: LinearCapsSnapshotReaderOptions) {
    this.options = options;
  }

  async read(): Promise<CapsSnapshot> {
    const inProgressCount = await this.countIssuesIn(PickGuard.IN_PROGRESS_STATUS);
    const fixingCount = await this.countIssuesIn(PickGuard.FIXING_STATUS);
    const buildingCount = inProgressCount + fixingCount;
    const inReviewCount = await this.countIssuesIn(LinearCapsSnapshotReader.IN_REVIEW_STATUS);
    const buildsStartedToday = await this.countBuildsStartedToday();
    return { buildingCount, inReviewCount, buildsStartedToday };
  }

  private async countIssuesIn(status: string): Promise<number> {
    const issues = await this.allIssuesOf(LinearCapsSnapshotReader.ISSUES_BY_STATUS_QUERY_FILE, { team: this.options.team, status }, z.object({ id: z.string() }));
    return issues.length;
  }

  private async countBuildsStartedToday(): Promise<number> {
    const utcMidnight = LinearCapsSnapshotReader.utcMidnightOf(this.options.now());
    const updatedIssues = await this.allIssuesOf(
      LinearCapsSnapshotReader.BUILDS_STARTED_TODAY_QUERY_FILE,
      { team: this.options.team, since: utcMidnight.toISOString(), historyFirst: LinearCapsSnapshotReader.HISTORY_PAGE_SIZE },
      LinearCapsSnapshotReader.UPDATED_ISSUE_SCHEMA,
    );
    const historyEntries = updatedIssues.flatMap((issue) => issue.history.nodes);
    return historyEntries.filter((entry) => LinearCapsSnapshotReader.isBuildStartedSince(entry, utcMidnight)).length;
  }

  private async allIssuesOf<TIssue>(queryFileName: string, variables: Record<string, unknown>, issueSchema: z.ZodType<TIssue>): Promise<TIssue[]> {
    const pageSchema: z.ZodType<IssuePage<TIssue>> = z.object({
      issues: z.object({ nodes: z.array(issueSchema), pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }) }),
    });
    const issues: TIssue[] = [];
    let after: string | null = null;
    for (;;) {
      const page: IssuePage<TIssue> = await this.options.client.query(queryFileName, { ...variables, first: LinearCapsSnapshotReader.ISSUE_PAGE_SIZE, after }, pageSchema);
      issues.push(...page.issues.nodes);
      const { hasNextPage, endCursor } = page.issues.pageInfo;
      if (!hasNextPage || endCursor === null) return issues;
      after = endCursor;
    }
  }

  private static isBuildStartedSince(entry: z.infer<typeof LinearCapsSnapshotReader.HISTORY_ENTRY_SCHEMA>, since: Date): boolean {
    const isClaimMove = LinearCapsSnapshotReader.RUNNING_BUILD_STATUSES.some((status) => entry.toState?.name === status);
    return isClaimMove && new Date(entry.createdAt) >= since;
  }

  private static utcMidnightOf(moment: Date): Date {
    return new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()));
  }
}
