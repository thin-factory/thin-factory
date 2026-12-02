import { Octokit } from "@octokit/rest";
import { ClaudeCodeHarness } from "../adapters/claude-code/claude-code-harness.ts";
import { GitHubCodeHost } from "../adapters/github/github-code-host.ts";
import { LinearGraphQLClient } from "../adapters/linear/linear-graphql-client.ts";
import { LinearTracker } from "../adapters/linear/linear-tracker.ts";
import { ProjectConfigLoader, type LoadedProjectConfig, type ProjectConfig } from "../config/project-config.ts";
import { ProcessRunner } from "../process/process-runner.ts";
import { BuildAgent, type BuildAgentEnvironment } from "../steps/build-agent.ts";
import { BuildStep } from "../steps/build-step.ts";
import { GateStep, type GateEnvironment } from "../steps/gate-step.ts";
import { InitStep } from "../steps/init-step.ts";
import { MainMovedStep } from "../steps/main-moved-step.ts";
import { OwnerDecisionStep, type OwnerDecisionEnvironment } from "../steps/owner-decision-step.ts";
import { ReviewabilityAgent, type ReviewabilityAgentEnvironment } from "../steps/reviewability-agent.ts";
import type { StepEnvironment, StepPorts } from "../steps/step.ts";
import { TriageAgent } from "../steps/triage-agent.ts";
import { TriageStep, type TriageEnvironment } from "../steps/triage-step.ts";
import { BuildHandoff } from "./build-handoff.ts";
import { EnvironmentVariables } from "./environment-variables.ts";
import { GateHandoff } from "./gate-handoff.ts";
import { TriageHandoff } from "./triage-handoff.ts";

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

  initStep(teamKey: string): InitStep {
    const tracker = new LinearTracker(new LinearGraphQLClient(this.variables.linearApiKey(), fetch), teamKey);
    return new InitStep(tracker, this.projectDirectory);
  }

  async triageStep(): Promise<TriageStep> {
    const loaded = await ProjectConfigLoader.load(this.projectDirectory);
    return new TriageStep(this.ports(loaded.config), this.triageEnvironment(loaded));
  }

  triageAgent(): TriageAgent {
    return new TriageAgent(new ClaudeCodeHarness(new ProcessRunner(), this.environment), this.projectDirectory);
  }

  triageHandoff(directory: string): TriageHandoff {
    return new TriageHandoff(directory);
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

  async gateStep(): Promise<GateStep> {
    const loaded = await ProjectConfigLoader.load(this.projectDirectory);
    return new GateStep(this.ports(loaded.config), this.gateEnvironment(loaded));
  }

  async reviewabilityAgent(pullRequestDirectory: string): Promise<ReviewabilityAgent> {
    const harness = new ClaudeCodeHarness(new ProcessRunner(), this.environment);
    return new ReviewabilityAgent(harness, await this.reviewabilityAgentEnvironment(pullRequestDirectory));
  }

  gateHandoff(directory: string): GateHandoff {
    return new GateHandoff(directory);
  }

  async ownerDecisionStep(): Promise<OwnerDecisionStep> {
    const loaded = await ProjectConfigLoader.load(this.projectDirectory);
    return new OwnerDecisionStep(this.ports(loaded.config), this.ownerDecisionEnvironment(loaded));
  }

  async mainMovedStep(): Promise<MainMovedStep> {
    const loaded = await ProjectConfigLoader.load(this.projectDirectory);
    return new MainMovedStep(this.ports(loaded.config), this.stepEnvironment(loaded));
  }

  agentEnvironment(loaded: LoadedProjectConfig): BuildAgentEnvironment {
    const environment = { projectDirectory: this.projectDirectory, checkCommands: loaded.config.checkCommands };
    const guidance = loaded.guidance;
    if (guidance === undefined) return environment;
    return { ...environment, guidance };
  }

  stepEnvironment(loaded: LoadedProjectConfig): StepEnvironment {
    const runLink = this.variables.runLink();
    const environment = { now: () => new Date(), caps: loaded.config.caps };
    if (runLink === undefined) return environment;
    return { ...environment, runLink };
  }

  triageEnvironment(loaded: LoadedProjectConfig): TriageEnvironment {
    const environment = { ...this.stepEnvironment(loaded), priorities: loaded.config.priorities };
    const guidance = loaded.guidance;
    if (guidance === undefined) return environment;
    return { ...environment, guidance };
  }

  gateEnvironment(loaded: LoadedProjectConfig): GateEnvironment {
    const environment = this.stepEnvironment(loaded);
    const ciWorkflow = loaded.config.ciWorkflow;
    if (ciWorkflow === undefined) return environment;
    return { ...environment, ciWorkflow };
  }

  ownerDecisionEnvironment(loaded: LoadedProjectConfig): OwnerDecisionEnvironment {
    return { ...this.stepEnvironment(loaded), owners: loaded.config.owners };
  }

  async reviewabilityAgentEnvironment(pullRequestDirectory: string): Promise<ReviewabilityAgentEnvironment> {
    const loaded = await ProjectConfigLoader.load(this.projectDirectory);
    const environment = { projectDirectory: this.projectDirectory, pullRequestDirectory };
    const guidance = loaded.guidance;
    if (guidance === undefined) return environment;
    return { ...environment, guidance };
  }

  private ports(config: ProjectConfig): StepPorts {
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
    };
  }
}
