import { Octokit } from "@octokit/rest";
import { ClaudeCodeHarness } from "../adapters/claude-code/claude-code-harness.ts";
import { GitHubCodeHost } from "../adapters/github/github-code-host.ts";
import { LinearGraphQLClient } from "../adapters/linear/linear-graphql-client.ts";
import { LinearTracker } from "../adapters/linear/linear-tracker.ts";
import { ProjectConfigLoader, type LoadedProjectConfig, type ProjectConfig } from "../config/project-config.ts";
import { ProcessRunner } from "../process/process-runner.ts";
import { BuildAgent, type BuildAgentEnvironment } from "../steps/build-agent.ts";
import { BuildStep, type BuildStepPorts, type StepEnvironment } from "../steps/build-step.ts";
import { BuildHandoff } from "./build-handoff.ts";
import { EnvironmentVariables } from "./environment-variables.ts";

export class CompositionRoot {
  private static readonly GITHUB_URL = "https://github.com";

  private readonly environment: NodeJS.ProcessEnv;
  private readonly variables: EnvironmentVariables;
  private readonly projectDirectory: string;

  constructor(environment: NodeJS.ProcessEnv, projectDirectory: string) {
    this.environment = environment;
    this.variables = new EnvironmentVariables(environment);
    this.projectDirectory = projectDirectory;
  }

  async buildStep(): Promise<BuildStep> {
    const loaded = await ProjectConfigLoader.load(this.projectDirectory);
    return new BuildStep(this.ports(loaded.config), this.stepEnvironment(loaded));
  }

  async buildAgent(): Promise<BuildAgent> {
    const loaded = await ProjectConfigLoader.load(this.projectDirectory);
    return new BuildAgent(new ClaudeCodeHarness(new ProcessRunner(), this.environment), this.agentEnvironment(loaded));
  }

  buildHandoff(directory: string): BuildHandoff {
    return new BuildHandoff({ directory, projectDirectory: this.projectDirectory, processRunner: new ProcessRunner() });
  }

  agentEnvironment(loaded: LoadedProjectConfig): BuildAgentEnvironment {
    const environment = { projectDirectory: this.projectDirectory, checkCommands: loaded.config.checkCommands };
    const guidance = loaded.guidance;
    if (guidance === undefined) return environment;
    return { ...environment, guidance };
  }

  stepEnvironment(loaded: LoadedProjectConfig): StepEnvironment {
    const runLink = this.variables.runLink();
    const guidance = loaded.guidance;
    const environment = { projectDirectory: this.projectDirectory, now: () => new Date(), checkCommands: loaded.config.checkCommands };
    const environmentWithRunLink = runLink === undefined ? environment : { ...environment, runLink };
    if (guidance === undefined) return environmentWithRunLink;
    return { ...environmentWithRunLink, guidance };
  }

  private ports(config: ProjectConfig): BuildStepPorts {
    const secrets = this.variables.providerSecrets();
    const processRunner = new ProcessRunner();
    return {
      tracker: new LinearTracker(new LinearGraphQLClient(secrets.linearApiKey, fetch), config.tracker.teamKey),
      codeHost: new GitHubCodeHost({
        octokit: new Octokit({ auth: secrets.githubToken }),
        repository: config.codeHost.repository,
        pushUrl: `${CompositionRoot.GITHUB_URL}/${config.codeHost.repository}.git`,
        token: secrets.githubToken,
        processRunner,
      }),
      harness: new ClaudeCodeHarness(processRunner, this.environment),
    };
  }
}
