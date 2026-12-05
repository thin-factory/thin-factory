import { z } from "zod";
import type { GithubProjectScope } from "./github-project-scope.ts";
import type { GithubTrackerClient } from "./github-tracker-client.ts";

interface ProjectItemPage<TItem> {
  readonly organization: {
    readonly projectV2: { readonly items: { readonly nodes: TItem[]; readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null } } } | null;
  } | null;
}

export class GithubStatusCounter {
  static readonly ITEM_PAGE_SIZE = 100;

  private static readonly PROJECT_ITEMS_QUERY_FILE = "project-items.graphql";

  private static readonly ISSUE_TYPE_NAME = "Issue";

  private static readonly ITEM_SCHEMA = z.object({
    fieldValueByName: z.object({ name: z.string().nullable() }).nullable(),
    content: z.object({ __typename: z.string(), repository: z.object({ nameWithOwner: z.string() }).optional() }).nullable(),
  });

  private readonly client: GithubTrackerClient;

  private readonly scope: GithubProjectScope;

  constructor(client: GithubTrackerClient, scope: GithubProjectScope) {
    this.client = client;
    this.scope = scope;
  }

  async countIssuesIn(status: string): Promise<number> {
    const items = await this.allItemsOf(GithubStatusCounter.PROJECT_ITEMS_QUERY_FILE, {}, GithubStatusCounter.ITEM_SCHEMA);
    return items.filter((item) => this.isIssueOfThisRepository(item.content) && item.fieldValueByName?.name === status).length;
  }

  private isIssueOfThisRepository(content: z.infer<typeof GithubStatusCounter.ITEM_SCHEMA>["content"]): boolean {
    if (content?.__typename !== GithubStatusCounter.ISSUE_TYPE_NAME || content.repository === undefined) return false;
    return this.scope.isThisRepository(content.repository.nameWithOwner);
  }

  private async allItemsOf<TItem>(queryFileName: string, variables: Record<string, unknown>, itemSchema: z.ZodType<TItem>): Promise<TItem[]> {
    const pageSchema: z.ZodType<ProjectItemPage<TItem>> = z.object({
      organization: z
        .object({
          projectV2: z.object({ items: z.object({ nodes: z.array(itemSchema), pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }) }) }).nullable(),
        })
        .nullable(),
    });
    const projectVariables = { ...variables, organization: this.scope.project.organization, number: this.scope.project.number, first: GithubStatusCounter.ITEM_PAGE_SIZE };
    const items: TItem[] = [];
    let after: string | null = null;
    for (;;) {
      const page: ProjectItemPage<TItem> = await this.client.query(queryFileName, { ...projectVariables, after }, pageSchema);
      const projectV2 = page.organization?.projectV2 ?? null;
      if (projectV2 === null) throw new Error(`Project ${this.scope.projectName} not found`);
      items.push(...projectV2.items.nodes);
      const { hasNextPage, endCursor } = projectV2.items.pageInfo;
      if (!hasNextPage || endCursor === null) return items;
      after = endCursor;
    }
  }
}
