import { z } from "zod";
import type { TrackerIssueStatusReader } from "../tracker-issue-status-reader.ts";
import { GithubProjectScope } from "./github-project-scope.ts";
import type { GithubTrackerClient } from "./github-tracker-client.ts";

export class GithubIssueStatusReader implements TrackerIssueStatusReader {
  private static readonly ISSUE_STATUS_QUERY_FILE = "issue-status.graphql";

  private static readonly ISSUE_STATUS_SCHEMA = z.object({
    repository: z.object({ issue: z.object({ projectItems: z.object({ nodes: z.array(GithubProjectScope.PROJECT_ITEM_SCHEMA) }) }).nullable() }).nullable(),
  });

  private readonly client: GithubTrackerClient;

  private readonly scope: GithubProjectScope;

  constructor(client: GithubTrackerClient, scope: GithubProjectScope) {
    this.client = client;
    this.scope = scope;
  }

  async statusOf(identifier: string): Promise<string> {
    const issueNumber = this.scope.issueNumberOf(identifier);
    if (issueNumber === undefined) throw new Error(`${identifier} is not an Issue number`);
    const data = await this.client.query(GithubIssueStatusReader.ISSUE_STATUS_QUERY_FILE, this.scope.issueVariablesOf(issueNumber), GithubIssueStatusReader.ISSUE_STATUS_SCHEMA);
    if (data.repository === null) throw new Error(`Repository ${this.scope.repository} not found`);
    const { issue } = data.repository;
    if (issue === null) throw new Error(`Issue ${identifier} not found in ${this.scope.repository}`);
    const status = this.scope.statusOnThisProject(issue.projectItems.nodes);
    if (status === undefined) throw new Error(`Issue ${identifier} is not on Project ${this.scope.projectName}`);
    return status;
  }
}
