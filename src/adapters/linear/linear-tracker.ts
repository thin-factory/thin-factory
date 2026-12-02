import { z } from "zod";
import { FACTORY_LABELS, type FactoryLabel } from "../../domain/factory-label.ts";
import { ISSUE_STATUSES, type Issue, type IssueBlocker, type IssuePriority, type IssueStatus } from "../../domain/issue.ts";
import { RunComment } from "../../domain/run-comment.ts";
import type { IssueRunRecord } from "../../domain/run-record.ts";
import type { IssueFieldWrites } from "../../domain/triage-proposal.ts";
import type { PullRequestReference } from "../../ports/code-host.ts";
import type { IssueComment, RunRecordQuery, Tracker, TrackerSetup } from "../../ports/tracker.ts";
import type { LinearGraphQLClient } from "./linear-graphql-client.ts";

interface IssueNode {
  readonly id: string;
  readonly identifier: string;
  readonly title: string;
  readonly description: string | null;
  readonly priority: number;
  readonly sortOrder: number;
  readonly labels: { readonly nodes: readonly { readonly name: string }[] };
  readonly inverseRelations: { readonly nodes: readonly InverseRelationNode[] };
}

interface LinearState {
  readonly name: string;
  readonly type: string;
}

interface InverseRelationNode {
  readonly type: string;
  readonly issue: { readonly id: string; readonly state: LinearState };
}

interface RunCommentNode {
  readonly body: string;
  readonly issue: { readonly id: string } | null;
}

interface RunCommentPage {
  readonly nodes: readonly RunCommentNode[];
  readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null };
}

interface IssueCommentPage {
  readonly nodes: readonly IssueComment[];
  readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null };
}

interface WorkflowStateSetup {
  readonly type: "backlog" | "unstarted" | "started" | "completed" | "canceled";
  readonly color: string;
}

interface CommentIssueFilter {
  readonly team: { readonly key: { readonly eq: string } };
  readonly id?: { readonly eq: string };
}

interface CommentFilter {
  readonly createdAt?: { readonly gte: string };
  readonly body: { readonly contains: string };
  readonly issue: CommentIssueFilter;
}

export class MissingTrackerSetupError extends Error {
  constructor(teamKey: string, missingSetup: string) {
    super(`The Linear team ${teamKey} has no ${missingSetup}; run \`factory init\` to create it.`);
    this.name = "MissingTrackerSetupError";
  }
}

export class LinearTracker implements Tracker {
  private static readonly ISSUE_PAGE_SIZE = 250;

  private static readonly ISSUE_NUMBER_PATTERN = /^[1-9]\d*$/;

  private static readonly HELD_LABEL: FactoryLabel = "owner-held";

  private static readonly NEEDS_OWNER_LABEL: FactoryLabel = "needs-owner";

  private static readonly BLOCKS_RELATION_TYPE = "blocks";

  private static readonly UNKNOWN_BLOCKER_STATUS: IssueStatus = "Backlog";

  private static readonly CLOSED_STATUSES_BY_STATE_TYPE: ReadonlyMap<string, IssueStatus> = new Map([
    ["completed", "Done"],
    ["canceled", "Canceled"],
  ]);

  private static readonly PRIORITIES_BY_LINEAR_PRIORITY: readonly IssuePriority[] = ["none", "urgent", "high", "medium", "low"];

  private static readonly WORKFLOW_STATE_SETUPS: Readonly<Record<IssueStatus, WorkflowStateSetup>> = {
    Idea: { type: "backlog", color: "#bec2c8" },
    Backlog: { type: "backlog", color: "#bec2c8" },
    Ready: { type: "unstarted", color: "#e2e2e2" },
    Building: { type: "started", color: "#f2c94c" },
    "In Review": { type: "started", color: "#5e6ad2" },
    Done: { type: "completed", color: "#4cb782" },
    Canceled: { type: "canceled", color: "#95a2b3" },
  };

  private static readonly TEAM_QUERY = `
    query FactoryTeam($teamKey: String!) {
      teams(filter: { key: { eq: $teamKey } }) { nodes { id } }
    }`;

  private static readonly CREATE_WORKFLOW_STATE_MUTATION = `
    mutation FactoryCreateWorkflowState($input: WorkflowStateCreateInput!) {
      workflowStateCreate(input: $input) { success }
    }`;

  private static readonly WORKFLOW_STATES_QUERY = `
    query FactoryWorkflowStates($teamKey: String!) {
      workflowStates(filter: { team: { key: { eq: $teamKey } } }) { nodes { id name } }
    }`;

  private static readonly ISSUE_FIELDS =
    "id identifier title description priority sortOrder labels { nodes { name } } inverseRelations { nodes { type issue { id state { name type } } } }";

  private static readonly ISSUES_QUERY = `
    query FactoryIssues($stateId: ID!) {
      issues(filter: { state: { id: { eq: $stateId } } }, first: ${String(LinearTracker.ISSUE_PAGE_SIZE)}) {
        nodes { ${LinearTracker.ISSUE_FIELDS} }
      }
    }`;

  private static readonly FIND_ISSUE_QUERY = `
    query FactoryFindIssue($teamKey: String!, $number: Float!) {
      issues(filter: { team: { key: { eq: $teamKey } }, number: { eq: $number } }, first: 1) {
        nodes { ${LinearTracker.ISSUE_FIELDS} state { name } }
      }
    }`;

  private static readonly COMMENT_PAGE_SIZE = 250;

  private static readonly RUN_COMMENTS_QUERY = `
    query FactoryRunComments($filter: CommentFilter!, $after: String) {
      comments(filter: $filter, first: ${String(LinearTracker.COMMENT_PAGE_SIZE)}, after: $after) {
        nodes { body issue { id } }
        pageInfo { hasNextPage endCursor }
      }
    }`;

  private static readonly ISSUE_COMMENTS_QUERY = `
    query FactoryIssueComments($issueId: ID!, $after: String) {
      comments(filter: { issue: { id: { eq: $issueId } } }, first: ${String(LinearTracker.COMMENT_PAGE_SIZE)}, after: $after) {
        nodes { body createdAt }
        pageInfo { hasNextPage endCursor }
      }
    }`;

  private static readonly SET_STATUS_MUTATION = `
    mutation FactorySetStatus($issueId: String!, $stateId: String!) {
      issueUpdate(id: $issueId, input: { stateId: $stateId }) { success }
    }`;

  private static readonly UPDATE_FIELDS_MUTATION = `
    mutation FactoryUpdateFields($issueId: String!, $input: IssueUpdateInput!) {
      issueUpdate(id: $issueId, input: $input) { success }
    }`;

  private static readonly SET_RANK_MUTATION = `
    mutation FactorySetRank($issueId: String!, $rank: Float!) {
      issueUpdate(id: $issueId, input: { sortOrder: $rank }) { success }
    }`;

  private static readonly TEAM_LABELS_QUERY = `
    query FactoryTeamLabels($teamKey: String!, $name: String!) {
      issueLabels(filter: { name: { eq: $name }, team: { key: { eq: $teamKey } } }) { nodes { id } }
    }`;

  private static readonly CREATE_LABEL_MUTATION = `
    mutation FactoryCreateLabel($teamId: String!, $name: String!) {
      issueLabelCreate(input: { teamId: $teamId, name: $name }) { success }
    }`;

  private static readonly ADD_LABEL_MUTATION = `
    mutation FactoryAddLabel($issueId: String!, $labelId: String!) {
      issueAddLabel(id: $issueId, labelId: $labelId) { success }
    }`;

  private static readonly COMMENT_MUTATION = `
    mutation FactoryComment($issueId: String!, $body: String!) {
      commentCreate(input: { issueId: $issueId, body: $body }) { success }
    }`;

  private static readonly LINK_PULL_REQUEST_MUTATION = `
    mutation FactoryLinkPullRequest($issueId: String!, $url: String!, $title: String!) {
      attachmentCreate(input: { issueId: $issueId, url: $url, title: $title }) { success }
    }`;

  private static readonly WORKFLOW_STATES_SCHEMA = z.object({
    workflowStates: z.object({ nodes: z.array(z.object({ id: z.string(), name: z.string() })) }),
  });

  private static readonly TEAM_SCHEMA = z.object({ teams: z.object({ nodes: z.array(z.object({ id: z.string() })) }) });

  private static readonly CREATE_WORKFLOW_STATE_SCHEMA = z.object({ workflowStateCreate: z.object({ success: z.literal(true) }) });

  private static readonly ISSUE_NODE_SCHEMA = z.object({
    id: z.string(),
    identifier: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    priority: z.number().int(),
    sortOrder: z.number(),
    labels: z.object({ nodes: z.array(z.object({ name: z.string() })) }),
    inverseRelations: z.object({
      nodes: z.array(z.object({ type: z.string(), issue: z.object({ id: z.string(), state: z.object({ name: z.string(), type: z.string() }) }) })),
    }),
  });

  private static readonly ISSUES_SCHEMA = z.object({ issues: z.object({ nodes: z.array(LinearTracker.ISSUE_NODE_SCHEMA) }) });

  private static readonly FIND_ISSUE_SCHEMA = z.object({
    issues: z.object({ nodes: z.array(LinearTracker.ISSUE_NODE_SCHEMA.extend({ state: z.object({ name: z.string() }) })) }),
  });

  private static readonly RUN_COMMENTS_SCHEMA = z.object({
    comments: z.object({
      nodes: z.array(z.object({ body: z.string(), issue: z.object({ id: z.string() }).nullable() })),
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    }),
  });

  private static readonly ISSUE_COMMENTS_SCHEMA = z.object({
    comments: z.object({
      nodes: z.array(z.object({ body: z.string(), createdAt: z.string() })),
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    }),
  });

  private static readonly ISSUE_UPDATE_SCHEMA = z.object({ issueUpdate: z.object({ success: z.literal(true) }) });

  private static readonly TEAM_LABELS_SCHEMA = z.object({ issueLabels: z.object({ nodes: z.array(z.object({ id: z.string() })) }) });

  private static readonly CREATE_LABEL_SCHEMA = z.object({ issueLabelCreate: z.object({ success: z.literal(true) }) });

  private static readonly ADD_LABEL_SCHEMA = z.object({ issueAddLabel: z.object({ success: z.literal(true) }) });

  private static readonly COMMENT_SCHEMA = z.object({ commentCreate: z.object({ success: z.literal(true) }) });

  private static readonly LINK_PULL_REQUEST_SCHEMA = z.object({ attachmentCreate: z.object({ success: z.literal(true) }) });

  private readonly client: LinearGraphQLClient;
  private readonly teamKey: string;

  constructor(client: LinearGraphQLClient, teamKey: string) {
    this.client = client;
    this.teamKey = teamKey;
  }

  async listIssues(status: IssueStatus): Promise<Issue[]> {
    const stateId = await this.stateId(status);
    const data = await this.client.request(LinearTracker.ISSUES_QUERY, { stateId }, LinearTracker.ISSUES_SCHEMA);
    return data.issues.nodes.map((node) => LinearTracker.issueOf(node, status));
  }

  async findIssue(identifier: string): Promise<Issue | undefined> {
    const number = this.issueNumberOf(identifier);
    if (number === undefined) return undefined;
    const data = await this.client.request(LinearTracker.FIND_ISSUE_QUERY, { teamKey: this.teamKey, number }, LinearTracker.FIND_ISSUE_SCHEMA);
    const node = data.issues.nodes[0];
    if (node === undefined) return undefined;
    return LinearTracker.issueOf(node, LinearTracker.statusOf(identifier, node.state.name));
  }

  async setStatus(issueId: string, status: IssueStatus): Promise<void> {
    const stateId = await this.stateId(status);
    await this.client.request(LinearTracker.SET_STATUS_MUTATION, { issueId, stateId }, LinearTracker.ISSUE_UPDATE_SCHEMA);
  }

  async updateFields(issueId: string, fields: IssueFieldWrites): Promise<void> {
    const { priority, ...textFields } = fields;
    const input = priority === undefined ? textFields : { ...textFields, priority: LinearTracker.linearPriorityOf(priority) };
    await this.client.request(LinearTracker.UPDATE_FIELDS_MUTATION, { issueId, input }, LinearTracker.ISSUE_UPDATE_SCHEMA);
  }

  async addLabel(issueId: string, label: FactoryLabel): Promise<void> {
    const missingLabels = await this.addLabels(issueId, [label]);
    if (missingLabels.length > 0) throw new MissingTrackerSetupError(this.teamKey, `label named ${label}`);
  }

  async addLabels(issueId: string, labels: readonly string[]): Promise<string[]> {
    const labelIds = await Promise.all(labels.map((label) => this.teamLabelId(label)));
    for (const labelId of labelIds) {
      if (labelId === undefined) continue;
      await this.client.request(LinearTracker.ADD_LABEL_MUTATION, { issueId, labelId }, LinearTracker.ADD_LABEL_SCHEMA);
    }
    return labels.filter((_label, index) => labelIds[index] === undefined);
  }

  async setRank(issueId: string, rank: number): Promise<void> {
    await this.client.request(LinearTracker.SET_RANK_MUTATION, { issueId, rank }, LinearTracker.ISSUE_UPDATE_SCHEMA);
  }

  async comment(issueId: string, body: string): Promise<void> {
    await this.client.request(LinearTracker.COMMENT_MUTATION, { issueId, body }, LinearTracker.COMMENT_SCHEMA);
  }

  async listComments(issueId: string): Promise<IssueComment[]> {
    const comments: IssueComment[] = [];
    let after: string | null = null;
    do {
      const page = await this.issueCommentPage(issueId, after);
      comments.push(...page.nodes);
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after !== null);
    return comments;
  }

  private async issueCommentPage(issueId: string, after: string | null): Promise<IssueCommentPage> {
    const data = await this.client.request(LinearTracker.ISSUE_COMMENTS_QUERY, { issueId, after }, LinearTracker.ISSUE_COMMENTS_SCHEMA);
    return data.comments;
  }

  async linkPullRequest(issueId: string, pullRequest: PullRequestReference): Promise<void> {
    const title = `PR #${String(pullRequest.number)}`;
    await this.client.request(
      LinearTracker.LINK_PULL_REQUEST_MUTATION,
      { issueId, url: pullRequest.url, title },
      LinearTracker.LINK_PULL_REQUEST_SCHEMA,
    );
  }

  async listRunRecords(query: RunRecordQuery): Promise<IssueRunRecord[]> {
    const runRecords: IssueRunRecord[] = [];
    let after: string | null = null;
    do {
      const page = await this.runCommentPage(this.runCommentFilter(query), after);
      runRecords.push(...LinearTracker.runRecordsOf(page.nodes));
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after !== null);
    return runRecords;
  }

  async ensureStatuses(): Promise<TrackerSetup<IssueStatus>> {
    const stateNames = (await this.workflowStates()).map((state) => state.name);
    const missingStatuses = ISSUE_STATUSES.filter((status) => !stateNames.includes(status));
    if (missingStatuses.length === 0) return { created: [] };
    const teamId = await this.teamId();
    for (const status of missingStatuses) {
      const input = { teamId, name: status, ...LinearTracker.WORKFLOW_STATE_SETUPS[status] };
      await this.client.request(LinearTracker.CREATE_WORKFLOW_STATE_MUTATION, { input }, LinearTracker.CREATE_WORKFLOW_STATE_SCHEMA);
    }
    return { created: missingStatuses };
  }

  async ensureLabels(): Promise<TrackerSetup<FactoryLabel>> {
    const labelIds = await Promise.all(FACTORY_LABELS.map((label) => this.teamLabelId(label)));
    const missingLabels = FACTORY_LABELS.filter((_label, index) => labelIds[index] === undefined);
    if (missingLabels.length === 0) return { created: [] };
    const teamId = await this.teamId();
    for (const name of missingLabels) {
      await this.client.request(LinearTracker.CREATE_LABEL_MUTATION, { teamId, name }, LinearTracker.CREATE_LABEL_SCHEMA);
    }
    return { created: missingLabels };
  }

  private async teamId(): Promise<string> {
    const data = await this.client.request(LinearTracker.TEAM_QUERY, { teamKey: this.teamKey }, LinearTracker.TEAM_SCHEMA);
    const team = data.teams.nodes[0];
    if (team === undefined) throw new Error(`No Linear team has the key ${this.teamKey}.`);
    return team.id;
  }

  private runCommentFilter(query: RunRecordQuery): CommentFilter {
    const teamIssues: CommentIssueFilter = { team: { key: { eq: this.teamKey } } };
    const issue = query.issueId === undefined ? teamIssues : { ...teamIssues, id: { eq: query.issueId } };
    const filter: CommentFilter = { body: { contains: RunComment.MARKER_PREFIX }, issue };
    if (query.since === undefined) return filter;
    return { createdAt: { gte: query.since.toISOString() }, ...filter };
  }

  private async runCommentPage(filter: CommentFilter, after: string | null): Promise<RunCommentPage> {
    const data = await this.client.request(LinearTracker.RUN_COMMENTS_QUERY, { filter, after }, LinearTracker.RUN_COMMENTS_SCHEMA);
    return data.comments;
  }

  private static runRecordsOf(nodes: readonly RunCommentNode[]): IssueRunRecord[] {
    return nodes.flatMap((node) => {
      const record = RunComment.parse(node.body);
      if (record === undefined || node.issue === null) return [];
      return [{ ...record, issueId: node.issue.id }];
    });
  }

  private async workflowStates(): Promise<readonly { readonly id: string; readonly name: string }[]> {
    const data = await this.client.request(
      LinearTracker.WORKFLOW_STATES_QUERY,
      { teamKey: this.teamKey },
      LinearTracker.WORKFLOW_STATES_SCHEMA,
    );
    return data.workflowStates.nodes;
  }

  private async stateId(status: IssueStatus): Promise<string> {
    const state = (await this.workflowStates()).find((node) => node.name === status);
    if (state === undefined) throw new MissingTrackerSetupError(this.teamKey, `workflow state named ${status}`);
    return state.id;
  }

  private async teamLabelId(label: string): Promise<string | undefined> {
    const data = await this.client.request(LinearTracker.TEAM_LABELS_QUERY, { teamKey: this.teamKey, name: label }, LinearTracker.TEAM_LABELS_SCHEMA);
    return data.issueLabels.nodes[0]?.id;
  }

  private issueNumberOf(identifier: string): number | undefined {
    const teamPrefix = `${this.teamKey}-`;
    if (!identifier.startsWith(teamPrefix)) return undefined;
    const numberText = identifier.slice(teamPrefix.length);
    if (!LinearTracker.ISSUE_NUMBER_PATTERN.test(numberText)) return undefined;
    return Number(numberText);
  }

  private static statusOf(identifier: string, stateName: string): IssueStatus {
    const status = ISSUE_STATUSES.find((issueStatus) => issueStatus === stateName);
    if (status === undefined) throw new Error(`The Issue ${identifier} is in the workflow state ${stateName}, which is not a Factory Status.`);
    return status;
  }

  private static issueOf(node: IssueNode, status: IssueStatus): Issue {
    const labelNames = node.labels.nodes.map((label) => label.name);
    return {
      id: node.id,
      identifier: node.identifier,
      title: node.title,
      description: node.description ?? "",
      status,
      priority: LinearTracker.priorityOf(node.priority),
      rank: node.sortOrder,
      held: labelNames.includes(LinearTracker.HELD_LABEL),
      needsOwner: labelNames.includes(LinearTracker.NEEDS_OWNER_LABEL),
      blockers: LinearTracker.blockersOf(node.inverseRelations.nodes),
    };
  }

  private static blockersOf(inverseRelations: readonly InverseRelationNode[]): IssueBlocker[] {
    return inverseRelations
      .filter((relation) => relation.type === LinearTracker.BLOCKS_RELATION_TYPE)
      .map((relation) => ({ id: relation.issue.id, status: LinearTracker.blockerStatusOf(relation.issue.state) }));
  }

  private static blockerStatusOf(state: LinearState): IssueStatus {
    const factoryStatus = ISSUE_STATUSES.find((status) => status === state.name);
    if (factoryStatus !== undefined) return factoryStatus;
    return LinearTracker.CLOSED_STATUSES_BY_STATE_TYPE.get(state.type) ?? LinearTracker.UNKNOWN_BLOCKER_STATUS;
  }

  private static linearPriorityOf(priority: IssuePriority): number {
    return LinearTracker.PRIORITIES_BY_LINEAR_PRIORITY.indexOf(priority);
  }

  private static priorityOf(linearPriority: number): IssuePriority {
    const priority = LinearTracker.PRIORITIES_BY_LINEAR_PRIORITY[linearPriority];
    if (priority === undefined) throw new Error(`Linear priority ${String(linearPriority)} has no Factory priority`);
    return priority;
  }
}
