import { z } from "zod";
import type { GithubGuardClient } from "../code-host/github/github-guard-client.ts";

export interface GateHeadFacts {
  readonly sha: string;
  readonly branch: string;
  readonly unfinishedWorkflows: readonly string[];
  readonly hasGateResultAfterChecks: boolean;
}

interface WorkflowRun {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export class GithubPullRequestHeadReader {
  private static readonly GATE_STATUS_CONTEXT = "thin-factory/gate";

  private static readonly GATE_RESULT_STATES: readonly string[] = ["success", "failure"];

  private static readonly COMPLETED_STATUS = "completed";

  private static readonly CANCELLED_CONCLUSION = "cancelled";

  private static readonly PAGE_SIZE = 100;

  private static readonly PULL_REQUEST_SCHEMA = z.object({ head: z.object({ sha: z.string(), ref: z.string() }) });

  private static readonly WORKFLOW_RUNS_SCHEMA = z.object({
    workflow_runs: z.array(z.object({
        id: z.number(),
        name: z.string(),
        status: z.string(),
        conclusion: z.string().nullable(),
        created_at: z.string(),
        updated_at: z.string(),
      }),),
  });

  private static readonly STATUSES_SCHEMA = z.array(z.object({ context: z.string(), state: z.string(), created_at: z.string() }));

  private readonly client: GithubGuardClient;

  constructor(client: GithubGuardClient) {
    this.client = client;
  }

  async read(pullRequestNumber: number, workflowNames: readonly string[]): Promise<GateHeadFacts> {
    const pullRequest = await this.client.get(`/pulls/${String(pullRequestNumber)}`, GithubPullRequestHeadReader.PULL_REQUEST_SCHEMA);
    const { sha, ref: branch } = pullRequest.head;
    const workflowRuns = workflowNames.length === 0 ? [] : await this.workflowRunsOn(sha);
    const unfinishedWorkflows = workflowNames.filter((workflowName) => !GithubPullRequestHeadReader.isFinished(workflowName, workflowRuns));
    if (unfinishedWorkflows.length > 0) return { sha, branch, unfinishedWorkflows, hasGateResultAfterChecks: false };
    const listedRuns = workflowRuns.filter((workflowRun) => workflowNames.includes(workflowRun.name));
    return { sha, branch, unfinishedWorkflows, hasGateResultAfterChecks: await this.hasGateResultAfter(sha, listedRuns) };
  }

  private async hasGateResultAfter(sha: string, listedRuns: readonly WorkflowRun[]): Promise<boolean> {
    const statusesPath = `/commits/${sha}/statuses?per_page=${String(GithubPullRequestHeadReader.PAGE_SIZE)}`;
    const statuses = await this.client.get(statusesPath, GithubPullRequestHeadReader.STATUSES_SCHEMA);
    const checksFinishedAt = listedRuns.map((workflowRun) => Date.parse(workflowRun.updated_at)).reduce((latest, finishedAt) => Math.max(latest, finishedAt), Number.NEGATIVE_INFINITY);
    return statuses.some((status) => {
      const isGateResult = status.context === GithubPullRequestHeadReader.GATE_STATUS_CONTEXT && GithubPullRequestHeadReader.GATE_RESULT_STATES.includes(status.state);
      return isGateResult && Date.parse(status.created_at) >= checksFinishedAt;
    });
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
