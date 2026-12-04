import { z } from "zod";
import type { TrackerIssueClaim } from "../tracker-issue-claim.ts";
import type { LinearGuardClient } from "./linear-guard-client.ts";

export class LinearIssueClaim implements TrackerIssueClaim {
  private static readonly WORKFLOW_STATES_QUERY_FILE = "workflow-states.graphql";

  private static readonly MOVE_ISSUE_QUERY_FILE = "move-issue.graphql";

  private static readonly WORKFLOW_STATES_SCHEMA = z.object({ workflowStates: z.object({ nodes: z.array(z.object({ id: z.string() })) }) });

  private static readonly ISSUE_UPDATE_SCHEMA = z.object({ issueUpdate: z.object({ success: z.boolean() }) });

  private readonly client: LinearGuardClient;

  private readonly team: string;

  constructor(client: LinearGuardClient, team: string) {
    this.client = client;
    this.team = team;
  }

  async moveTo(issueId: string, statusName: string): Promise<void> {
    const states = await this.client.query(LinearIssueClaim.WORKFLOW_STATES_QUERY_FILE, { team: this.team, name: statusName }, LinearIssueClaim.WORKFLOW_STATES_SCHEMA);
    const [targetState] = states.workflowStates.nodes;
    if (targetState === undefined) throw new Error(`Linear team ${this.team} has no ${statusName} state`);
    const update = await this.client.query(LinearIssueClaim.MOVE_ISSUE_QUERY_FILE, { issueId, stateId: targetState.id }, LinearIssueClaim.ISSUE_UPDATE_SCHEMA);
    if (!update.issueUpdate.success) throw new Error(`Linear did not move Issue ${issueId} to ${statusName}`);
  }
}
