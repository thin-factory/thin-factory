export class EnvironmentVariables {
  private readonly variables: NodeJS.ProcessEnv;

  constructor(variables: NodeJS.ProcessEnv) {
    this.variables = variables;
  }

  runLink(): string | undefined {
    const serverUrl = this.variables.GITHUB_SERVER_URL;
    const repository = this.variables.GITHUB_REPOSITORY;
    const runId = this.variables.GITHUB_RUN_ID;
    const isActionsRun = serverUrl !== undefined && repository !== undefined && runId !== undefined;
    if (!isActionsRun) return undefined;
    return `${serverUrl}/${repository}/actions/runs/${runId}`;
  }
}
