import { z } from "zod";
import type { GithubGuardClient } from "./github-guard-client.ts";

export interface PullRequestHead {
  readonly sha: string;
  readonly branch: string;
  readonly unfinishedWorkflows: readonly string[];
}

interface WorkflowRun {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly created_at: string;
}

export class GithubPullRequestHeadReader {
  private static readonly COMPLETED_STATUS = "completed";

  private static readonly CANCELLED_CONCLUSION = "cancelled";

  private static readonly PAGE_SIZE = 100;

  private static readonly PULL_REQUEST_SCHEMA = z.object({ head: z.object({ sha: z.string(), ref: z.string() }) });

  private static readonly WORKFLOW_RUNS_SCHEMA = z.object({
    workflow_runs: z.array(z.object({ id: z.number(), name: z.string(), status: z.string(), conclusion: z.string().nullable(), created_at: z.string() })),
  });

  private readonly client: GithubGuardClient;

  constructor(client: GithubGuardClient) {
    this.client = client;
  }

  async read(pullRequestNumber: number, workflowNames: readonly string[]): Promise<PullRequestHead> {
    const pullRequest = await this.client.get(`/pulls/${String(pullRequestNumber)}`, GithubPullRequestHeadReader.PULL_REQUEST_SCHEMA);
    const { sha, ref: branch } = pullRequest.head;
    if (workflowNames.length === 0) return { sha, branch, unfinishedWorkflows: [] };
    const workflowRuns = await this.workflowRunsOn(sha);
    const unfinishedWorkflows = workflowNames.filter((workflowName) => !GithubPullRequestHeadReader.isFinished(workflowName, workflowRuns));
    return { sha, branch, unfinishedWorkflows };
  }

  private async workflowRunsOn(sha: string): Promise<WorkflowRun[]> {
    const workflowRuns: WorkflowRun[] = [];
    for (let page = 1; ; page += 1) {
      const runsPath = `/actions/runs?head_sha=${sha}&per_page=${String(GithubPullRequestHeadReader.PAGE_SIZE)}&page=${String(page)}`;
      const { workflow_runs: pageRuns } = await this.client.get(runsPath, GithubPullRequestHeadReader.WORKFLOW_RUNS_SCHEMA);
      workflowRuns.push(...pageRuns);
      if (pageRuns.length < GithubPullRequestHeadReader.PAGE_SIZE) return workflowRuns;
    }
  }

  private static isFinished(workflowName: string, workflowRuns: readonly WorkflowRun[]): boolean {
    const runsOfWorkflow = workflowRuns.filter((workflowRun) => workflowRun.name === workflowName);
    const latestRun = runsOfWorkflow.toSorted((first, second) => second.created_at.localeCompare(first.created_at) || second.id - first.id)[0];
    if (latestRun === undefined) return false;
    const isEveryRunCompleted = runsOfWorkflow.every((workflowRun) => workflowRun.status === GithubPullRequestHeadReader.COMPLETED_STATUS);
    const isLatestCancelled = latestRun.conclusion === GithubPullRequestHeadReader.CANCELLED_CONCLUSION;
    return isEveryRunCompleted && !isLatestCancelled;
  }
}
