import { z } from "zod";
import type { LinearGuardClient } from "./linear-guard-client.ts";

export class LinearIssueStatusReader {
  private static readonly ISSUE_STATUS_QUERY_FILE = "issue-status.graphql";

  private static readonly ISSUE_STATUS_SCHEMA = z.object({ issue: z.object({ state: z.object({ name: z.string() }) }) });

  private readonly client: LinearGuardClient;

  constructor(client: LinearGuardClient) {
    this.client = client;
  }

  async statusOf(identifier: string): Promise<string> {
    const data = await this.client.query(LinearIssueStatusReader.ISSUE_STATUS_QUERY_FILE, { identifier }, LinearIssueStatusReader.ISSUE_STATUS_SCHEMA);
    return data.issue.state.name;
  }
}
