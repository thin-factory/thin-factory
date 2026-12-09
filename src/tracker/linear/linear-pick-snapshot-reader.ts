import { z } from "zod";
import type { LinearGuardClient } from "./linear-guard-client.ts";
import type { BlockerSnapshot, PickCandidate, TrackerPickReader } from "../tracker-pick-reader.ts";

export class LinearPickSnapshotReader implements TrackerPickReader {
  private static readonly QUERY_FILE = "pick-candidate.graphql";

  private static readonly IDENTIFIER_SEPARATOR = "-";

  private static readonly BLOCKS_RELATION = "blocks";

  private static readonly FINISHED_STATE_TYPES: readonly string[] = ["completed", "canceled"];

  private static readonly RELATION_SCHEMA = z.object({ type: z.string(), issue: z.object({ identifier: z.string(), state: z.object({ type: z.string() }) }) });

  private static readonly ISSUES_SCHEMA = z.object({
    issues: LinearPickSnapshotReader.nodesOf(
      z.object({
        id: z.string(),
        identifier: z.string(),
        state: z.object({ name: z.string() }),
        labels: LinearPickSnapshotReader.nodesOf(z.object({ name: z.string() })),
        inverseRelations: LinearPickSnapshotReader.nodesOf(LinearPickSnapshotReader.RELATION_SCHEMA),
        children: LinearPickSnapshotReader.nodesOf(z.object({ id: z.string() })),
      }),
    ),
  });

  private readonly client: LinearGuardClient;

  private readonly project: string;

  constructor(client: LinearGuardClient, project: string) {
    this.client = client;
    this.project = project;
  }

  async read(identifiers: readonly string[]): Promise<readonly PickCandidate[]> {
    const numbers = identifiers.flatMap((identifier) => LinearPickSnapshotReader.issueNumberOf(identifier));
    if (numbers.length === 0) return [];
    const data = await this.client.query(LinearPickSnapshotReader.QUERY_FILE, { project: this.project, numbers }, LinearPickSnapshotReader.ISSUES_SCHEMA);
    const candidates = data.issues.nodes.map((issue) => ({
      identifier: issue.identifier,
      issueId: issue.id,
      statusName: issue.state.name,
      labelNames: issue.labels.nodes.map((label) => label.name),
      blockers: LinearPickSnapshotReader.blockersOf(issue.inverseRelations.nodes),
      subIssueCount: issue.children.nodes.length,
    }));
    return identifiers.flatMap((identifier) => candidates.filter((candidate) => candidate.identifier === identifier));
  }

  private static issueNumberOf(identifier: string): number[] {
    const separatorIndex = identifier.lastIndexOf(LinearPickSnapshotReader.IDENTIFIER_SEPARATOR);
    const hasTeamPrefix = separatorIndex > 0;
    if (!hasTeamPrefix) return [];
    const issueNumber = Number(identifier.slice(separatorIndex + 1));
    if (!Number.isInteger(issueNumber)) return [];
    return [issueNumber];
  }

  private static nodesOf<TNode extends z.ZodType>(node: TNode) {
    return z.object({ nodes: z.array(node) });
  }

  private static blockersOf(relations: readonly z.infer<typeof LinearPickSnapshotReader.RELATION_SCHEMA>[]): BlockerSnapshot[] {
    return relations
      .filter((relation) => relation.type === LinearPickSnapshotReader.BLOCKS_RELATION)
      .map((relation) => ({ identifier: relation.issue.identifier, finished: LinearPickSnapshotReader.FINISHED_STATE_TYPES.includes(relation.issue.state.type) }));
  }
}
