import { z } from "zod";
import type { TrackerStatusCounter } from "../tracker-status-counter.ts";
import type { LinearGuardClient } from "./linear-guard-client.ts";

interface IssuePage<TIssue> {
  readonly issues: { readonly nodes: TIssue[]; readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null } };
}

export class LinearStatusCounter implements TrackerStatusCounter {
  static readonly ISSUE_PAGE_SIZE = 50;

  static readonly HISTORY_PAGE_SIZE = 50;

  private static readonly ISSUES_BY_STATUS_QUERY_FILE = "issues-by-status.graphql";

  private static readonly MOVES_INTO_STATUS_SINCE_QUERY_FILE = "moves-into-status-since.graphql";

  private static readonly HISTORY_ENTRY_SCHEMA = z.object({ createdAt: z.iso.datetime(), toState: z.object({ name: z.string() }).nullable() });

  private static readonly UPDATED_ISSUE_SCHEMA = z.object({ history: z.object({ nodes: z.array(LinearStatusCounter.HISTORY_ENTRY_SCHEMA) }) });

  private readonly client: LinearGuardClient;

  private readonly project: string;

  constructor(client: LinearGuardClient, project: string) {
    this.client = client;
    this.project = project;
  }

  async countIssuesIn(status: string): Promise<number> {
    const issues = await this.allIssuesOf(LinearStatusCounter.ISSUES_BY_STATUS_QUERY_FILE, { project: this.project, status }, z.object({ id: z.string() }));
    return issues.length;
  }

  async countMovesIntoSince(status: string, since: Date): Promise<number> {
    const updatedIssues = await this.allIssuesOf(
      LinearStatusCounter.MOVES_INTO_STATUS_SINCE_QUERY_FILE,
      { project: this.project, since: since.toISOString(), historyFirst: LinearStatusCounter.HISTORY_PAGE_SIZE },
      LinearStatusCounter.UPDATED_ISSUE_SCHEMA,
    );
    const historyEntries = updatedIssues.flatMap((issue) => issue.history.nodes);
    return historyEntries.filter((entry) => LinearStatusCounter.isMoveIntoSince(entry, status, since)).length;
  }

  private async allIssuesOf<TIssue>(queryFileName: string, variables: Record<string, unknown>, issueSchema: z.ZodType<TIssue>): Promise<TIssue[]> {
    const pageSchema: z.ZodType<IssuePage<TIssue>> = z.object({
      issues: z.object({ nodes: z.array(issueSchema), pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }) }),
    });
    const issues: TIssue[] = [];
    let after: string | null = null;
    for (;;) {
      const page: IssuePage<TIssue> = await this.client.query(queryFileName, { ...variables, first: LinearStatusCounter.ISSUE_PAGE_SIZE, after }, pageSchema);
      issues.push(...page.issues.nodes);
      const { hasNextPage, endCursor } = page.issues.pageInfo;
      if (!hasNextPage || endCursor === null) return issues;
      after = endCursor;
    }
  }

  private static isMoveIntoSince(entry: z.infer<typeof LinearStatusCounter.HISTORY_ENTRY_SCHEMA>, status: string, since: Date): boolean {
    const isMoveInto = entry.toState?.name === status;
    return isMoveInto && new Date(entry.createdAt) >= since;
  }
}
