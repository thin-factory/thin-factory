import { z } from "zod";
import type { BlockerSnapshot, PickCandidate, TrackerPickReader } from "../tracker-pick-reader.ts";
import { GithubProjectScope } from "./github-project-scope.ts";
import type { GithubTrackerClient } from "./github-tracker-client.ts";

export class GithubPickSnapshotReader implements TrackerPickReader {
  private static readonly QUERY_FILE = "pick-candidate.graphql";

  private static readonly CLOSED_STATE = "CLOSED";

  private static readonly BLOCKER_SCHEMA = z.object({ number: z.number(), state: z.string(), repository: z.object({ nameWithOwner: z.string() }) });

  private static readonly PICK_CANDIDATE_SCHEMA = z.object({
    repository: z
      .object({
        issue: z
          .object({
            id: z.string(),
            labels: z.object({ nodes: z.array(z.object({ name: z.string() })) }),
            blockedBy: z.object({ nodes: z.array(GithubPickSnapshotReader.BLOCKER_SCHEMA) }),
            subIssues: z.object({ totalCount: z.number() }),
            projectItems: z.object({ nodes: z.array(GithubProjectScope.PROJECT_ITEM_SCHEMA) }),
          })
          .nullable(),
      })
      .nullable(),
  });

  private readonly client: GithubTrackerClient;

  private readonly scope: GithubProjectScope;

  constructor(client: GithubTrackerClient, scope: GithubProjectScope) {
    this.client = client;
    this.scope = scope;
  }

  async read(identifiers: readonly string[]): Promise<readonly PickCandidate[]> {
    const candidates: PickCandidate[] = [];
    for (const identifier of identifiers) {
      const candidate = await this.candidateOf(identifier);
      if (candidate !== undefined) candidates.push(candidate);
    }
    return candidates;
  }

  private async candidateOf(identifier: string): Promise<PickCandidate | undefined> {
    const issueNumber = this.scope.issueNumberOf(identifier);
    if (issueNumber === undefined) return undefined;
    const data = await this.client.query(GithubPickSnapshotReader.QUERY_FILE, this.scope.issueVariablesOf(issueNumber), GithubPickSnapshotReader.PICK_CANDIDATE_SCHEMA);
    if (data.repository === null) throw new Error(`Repository ${this.scope.repository} not found`);
    const { issue } = data.repository;
    if (issue === null) return undefined;
    const statusName = this.scope.statusOnThisProject(issue.projectItems.nodes);
    if (statusName === undefined) return undefined;
    return {
      identifier,
      issueId: issue.id,
      statusName,
      labelNames: issue.labels.nodes.map((label) => label.name),
      blockers: issue.blockedBy.nodes.map((blocker) => this.blockerOf(blocker)),
      subIssueCount: issue.subIssues.totalCount,
    };
  }

  private blockerOf(blocker: z.infer<typeof GithubPickSnapshotReader.BLOCKER_SCHEMA>): BlockerSnapshot {
    const issueNumber = String(blocker.number);
    const identifier = this.scope.isThisRepository(blocker.repository.nameWithOwner) ? issueNumber : `${blocker.repository.nameWithOwner}#${issueNumber}`;
    return { identifier, finished: blocker.state === GithubPickSnapshotReader.CLOSED_STATE };
  }
}
