import { z } from "zod";
import type { TrackerIssueClaim } from "../tracker-issue-claim.ts";
import type { GithubProjectScope } from "./github-project-scope.ts";
import type { GithubTrackerClient } from "./github-tracker-client.ts";

export class GithubIssueClaim implements TrackerIssueClaim {
  private static readonly CLAIM_TARGET_QUERY_FILE = "claim-target.graphql";

  private static readonly MOVE_ISSUE_QUERY_FILE = "move-issue.graphql";

  private static readonly CLAIM_TARGET_SCHEMA = z.object({
    organization: z
      .object({
        projectV2: z.object({ id: z.string(), field: z.object({ id: z.string(), options: z.array(z.object({ id: z.string(), name: z.string() })) }).nullable() }).nullable(),
      })
      .nullable(),
    node: z.object({ projectItems: z.object({ nodes: z.array(z.object({ id: z.string(), project: z.object({ id: z.string() }) })) }) }).nullable(),
  });

  private static readonly ITEM_MOVED_SCHEMA = z.object({ updateProjectV2ItemFieldValue: z.object({ projectV2Item: z.object({ id: z.string() }) }) });

  private readonly client: GithubTrackerClient;

  private readonly scope: GithubProjectScope;

  constructor(client: GithubTrackerClient, scope: GithubProjectScope) {
    this.client = client;
    this.scope = scope;
  }

  async moveTo(issueId: string, status: string): Promise<void> {
    const { organization, node } = await this.client.query(
      GithubIssueClaim.CLAIM_TARGET_QUERY_FILE,
      { organization: this.scope.project.organization, number: this.scope.project.number, issueId },
      GithubIssueClaim.CLAIM_TARGET_SCHEMA,
    );
    const project = organization?.projectV2 ?? null;
    if (project === null) throw new Error(`Project ${this.scope.projectName} not found`);
    if (project.field === null) throw new Error(`Project ${this.scope.projectName} has no Status field`);
    const option = project.field.options.find((statusOption) => statusOption.name === status);
    if (option === undefined) throw new Error(`Project ${this.scope.projectName} has no ${status} Status option`);
    const projectItem = node?.projectItems.nodes.find((item) => item.project.id === project.id);
    if (projectItem === undefined) throw new Error(`Issue ${issueId} is not on Project ${this.scope.projectName}`);
    await this.client.query(
      GithubIssueClaim.MOVE_ISSUE_QUERY_FILE,
      { projectId: project.id, itemId: projectItem.id, fieldId: project.field.id, optionId: option.id },
      GithubIssueClaim.ITEM_MOVED_SCHEMA,
    );
  }
}
