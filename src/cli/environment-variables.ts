export interface ProviderSecrets {
  readonly linearApiKey: string;
  readonly githubToken: string;
}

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

  providerSecrets(): ProviderSecrets {
    return { linearApiKey: this.linearApiKey(), githubToken: this.secret("FACTORY_GITHUB_TOKEN") };
  }

  linearApiKey(): string {
    return this.secret("LINEAR_API_KEY");
  }

  private secret(name: string): string {
    const value = this.variables[name];
    if (value === undefined || value === "") throw new Error(`The secret ${name} is not set.`);
    return value;
  }
}
