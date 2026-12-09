import { z } from "zod";
import type { TrackerIssueClaim } from "../tracker-issue-claim.ts";
import type { LinearGuardClient } from "./linear-guard-client.ts";

export class LinearIssueClaim implements TrackerIssueClaim {
  private static readonly ISSUE_TEAM_STATES_QUERY_FILE = "issue-team-states.graphql";

  private static readonly MOVE_ISSUE_QUERY_FILE = "move-issue.graphql";

  private static readonly ISSUE_TEAM_STATES_SCHEMA = z.object({ issue: z.object({ team: z.object({ key: z.string(), states: z.object({ nodes: z.array(z.object({ id: z.string() })) }) }) }) });

  private static readonly ISSUE_UPDATE_SCHEMA = z.object({ issueUpdate: z.object({ success: z.boolean() }) });

  private readonly client: LinearGuardClient;

  constructor(client: LinearGuardClient) {
    this.client = client;
  }

  async moveTo(issueId: string, statusName: string): Promise<void> {
    const { team } = (await this.client.query(LinearIssueClaim.ISSUE_TEAM_STATES_QUERY_FILE, { issueId, name: statusName }, LinearIssueClaim.ISSUE_TEAM_STATES_SCHEMA)).issue;
    const [targetState] = team.states.nodes;
    if (targetState === undefined) throw new Error(`Linear team ${team.key} has no ${statusName} state`);
    const update = await this.client.query(LinearIssueClaim.MOVE_ISSUE_QUERY_FILE, { issueId, stateId: targetState.id }, LinearIssueClaim.ISSUE_UPDATE_SCHEMA);
    if (!update.issueUpdate.success) throw new Error(`Linear did not move Issue ${issueId} to ${statusName}`);
  }
}
