export interface GateHeadFacts {
  readonly sha: string;
  readonly branch: string;
  readonly unfinishedWorkflows: readonly string[];
  readonly hasGateResultAfterChecks: boolean;
}

export interface PullRequestHeadReader {
  read(pullRequestNumber: number, workflowNames: readonly string[]): Promise<GateHeadFacts>;
}
