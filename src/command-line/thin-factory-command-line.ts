import { fileURLToPath } from "node:url";
import { Argument, Command, CommanderError, InvalidArgumentError, Option } from "commander";
import { AgentRunner, type AgentRunOutcome } from "../agent-run/agent-runner.ts";
import { ProcessRunner } from "../agent-run/process-runner.ts";
import { GithubActionsEntry, type GithubActionsRun, type GithubNativeEvent } from "../entries/github-actions-entry.ts";
import { GithubPullRequestLookup } from "../entries/github-pull-request-lookup.ts";
import { GithubWorkflowGenerator, type PinnedProjectConfig } from "../entries/github-workflow-generator.ts";
import { LocalEntry, type LocalEventOptions } from "../entries/local-entry.ts";
import { GithubGateRoundReader } from "../guards/github-gate-round-reader.ts";
import { GithubGuardClient } from "../guards/github-guard-client.ts";
import { GithubPullRequestHeadReader } from "../guards/github-pull-request-head-reader.ts";
import { CapsSnapshotReader } from "../guards/caps-snapshot-reader.ts";
import type { ProjectConfig } from "../project-config/project-config.ts";
import { ProjectConfigLoader } from "../project-config/project-config-loader.ts";
import { THIN_FACTORY_EVENT_KINDS, STEP_NAMES, type DispatchEvent, type ThinFactoryEvent, type ThinFactoryEventKind, type StepName } from "../routing/thin-factory-event.ts";
import { Router, type RoleDirectory, type RoutingDecision } from "../routing/router.ts";
import { BuildStepRunner, type BuildRunOutcome } from "../step-run/build-step-runner.ts";
import { GateStepRunner, type GateRunOutcome } from "../step-run/gate-step-runner.ts";
import { StepRunner, type StepRunContext } from "../step-run/step-runner.ts";
import { LinearGuardClient } from "../tracker/linear/linear-guard-client.ts";
import { LinearIssueClaim } from "../tracker/linear/linear-issue-claim.ts";
import { LinearIssueStatusReader } from "../tracker/linear/linear-issue-status-reader.ts";
import { LinearPickSnapshotReader } from "../tracker/linear/linear-pick-snapshot-reader.ts";
import { LinearStatusCounter } from "../tracker/linear/linear-status-counter.ts";

export interface CommandLineOutput {
  write(text: string): void;
}

interface GithubEntryOptions {
  readonly run?: StepName;
}

interface RunOptions {
  readonly issue?: string;
  readonly pr?: number;
}

export class ThinFactoryCommandLine {
  private static readonly SUCCESS_EXIT_CODE = 0;

  private static readonly TIMED_OUT_EXIT_CODE = 1;

  private static readonly CONFIG_INVALID_EXIT_CODE = 1;

  private static readonly HARNESS_NOT_FOUND_EXIT_CODE = 1;

  private static readonly LINEAR_API_KEY_VARIABLE = "LINEAR_API_KEY";

  private static readonly GITHUB_TOKEN_VARIABLE = "GH_TOKEN";

  private static readonly THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

  private readonly output: CommandLineOutput;

  constructor(output: CommandLineOutput) {
    this.output = output;
  }

  async run(argv: readonly string[]): Promise<number> {
    try {
      await this.program().parseAsync(argv, { from: "user" });
      return ThinFactoryCommandLine.SUCCESS_EXIT_CODE;
    } catch (error) {
      if (error instanceof CommanderError) return error.exitCode;
      throw error;
    }
  }

  private program(): Command {
    const program = new Command("thin-factory")
      .exitOverride()
      .configureOutput({ writeOut: (text) => { this.output.write(text); } });
    program
      .command("route")
      .description("print which Steps an event selects, without running them")
      .addArgument(new Argument("<event>", "Thin Factory Event kind").choices(THIN_FACTORY_EVENT_KINDS))
      .option("--schedule <name>", "the schedule that fired (schedule)")
      .addOption(new Option("--step <step>", "the Step asked for (dispatch)").choices(STEP_NAMES))
      .option("--pr <number>", "the PR number (pr.*, checks.completed)", (value) => ThinFactoryCommandLine.pullRequestNumberOf(value))
      .option("--branch <branch>", "the PR head branch (pr.*, checks.completed)")
      .option("--author <login>", "the PR author (pr.opened, pr.merged)")
      .option("--actor <login>", "who acted (pr.opened, pr.review, pr.comment, pr.closed)")
      .option("--state <state>", "the review state (pr.review)")
      .option("--conclusion <conclusion>", "the checks conclusion (checks.completed)")
      .action(async (eventKind: ThinFactoryEventKind, options: LocalEventOptions, command: Command) => {
        const event = ThinFactoryCommandLine.localEventOf(eventKind, options, command);
        this.printRoute(event, await ThinFactoryCommandLine.projectConfig(command));
      });
    program
      .command("run")
      .description("dispatch a Step and run the Steps it selects in the Project in the current directory")
      .addArgument(new Argument("<step>", "the Step to dispatch").choices(STEP_NAMES))
      .option("--issue <identifier>", "the Issue the Step should work on, e.g. KUD-42")
      .option("--pr <number>", "the PR the Step should work on, e.g. 57", (value) => ThinFactoryCommandLine.pullRequestNumberOf(value))
      .action(async (step: StepName, options: RunOptions, command: Command) => {
        await this.runDispatchedStep(ThinFactoryCommandLine.dispatchEventOf(step, options), await ThinFactoryCommandLine.projectConfig(command), command);
      });
    program
      .command("entry")
      .description("convert an environment's native event and print which Steps it selects")
      .command("github")
      .description("route the GitHub Actions event of this run and write the selected Steps to GITHUB_OUTPUT")
      .addOption(new Option("--run <step>", "run this Step instead, if the event selects it").choices(STEP_NAMES))
      .action(async (options: GithubEntryOptions, command: Command) => {
        const run = ThinFactoryCommandLine.githubActionsRun(command);
        const config = await ThinFactoryCommandLine.projectConfig(command);
        if (options.run === undefined) {
          await this.routeGithubEvent(run, config, command);
          return;
        }
        await this.runGithubEventStep(options.run, run, config, command);
      });
    program
      .command("workflow")
      .description("print the workflow an environment needs to run the Thin Factory")
      .command("github")
      .description("print .github/workflows/thin-factory.yml generated from the Project config")
      .action(async (_options: unknown, command: Command) => {
        const config = ThinFactoryCommandLine.pinnedConfigOf(await ThinFactoryCommandLine.projectConfig(command), command);
        this.output.write(GithubWorkflowGenerator.generate(config));
      });
    return program;
  }

  private async routeGithubEvent(run: GithubActionsRun, config: ProjectConfig, command: Command): Promise<void> {
    const decision = await this.decideGithubEvent(run, config, command);
    await GithubActionsEntry.writeSelectedSteps(run, decision?.steps ?? []);
  }

  private async runGithubEventStep(step: StepName, run: GithubActionsRun, config: ProjectConfig, command: Command): Promise<void> {
    const decision = await this.decideGithubEvent(run, config, command);
    if (decision === undefined) return;
    const selectedSteps = decision.steps.filter((selectedStep) => selectedStep === step);
    await this.runSteps(selectedSteps, decision.event, config, command);
  }

  private async decideGithubEvent(run: GithubActionsRun, config: ProjectConfig, command: Command): Promise<RoutingDecision | undefined> {
    const nativeEvent = await GithubActionsEntry.readNativeEvent(run);
    const pullRequestLookup = new GithubPullRequestLookup({ repository: run.repository, token: run.token, fetchImplementation: fetch });
    const event = await ThinFactoryCommandLine.thinFactoryEventOf(new GithubActionsEntry(config, pullRequestLookup), nativeEvent, command);
    if (event === undefined) {
      this.output.write(`${GithubActionsEntry.describeUnconverted(nativeEvent)}\n`);
      return undefined;
    }
    const decision = ThinFactoryCommandLine.routerOf(config).select(event);
    this.output.write(`${decision.describe()}\n`);
    return decision;
  }

  private static async thinFactoryEventOf(entry: GithubActionsEntry, nativeEvent: GithubNativeEvent, command: Command): Promise<ThinFactoryEvent | undefined> {
    try {
      return await entry.toThinFactoryEvent(nativeEvent);
    } catch (error) {
      command.error(`error: ${ThinFactoryCommandLine.messageOf(error)}`, { code: "thinFactory.eventUnconverted" });
    }
  }

  private printRoute(event: ThinFactoryEvent, config: ProjectConfig): void {
    const decision = ThinFactoryCommandLine.routerOf(config).select(event);
    this.output.write(`${decision.describe()}\n`);
  }

  private async runDispatchedStep(event: DispatchEvent, config: ProjectConfig, command: Command): Promise<void> {
    const decision = ThinFactoryCommandLine.routerOf(config).select(event);
    this.output.write(`${decision.describe()}\n`);
    await this.runSteps(decision.steps, event, config, command);
  }

  private async runSteps(steps: readonly StepName[], event: ThinFactoryEvent, config: ProjectConfig, command: Command): Promise<void> {
    const stepRunner = new StepRunner(new AgentRunner(new ProcessRunner()));
    const context = { event, config, projectDirectory: process.cwd(), thinFactoryDirectory: ThinFactoryCommandLine.THIN_FACTORY_DIRECTORY, environment: process.env };
    const exitCodes: number[] = [];
    for (const selectedStep of steps) {
      exitCodes.push(await this.runStep(selectedStep, stepRunner, context, command));
    }
    const firstFailedExitCode = exitCodes.find((exitCode) => exitCode !== ThinFactoryCommandLine.SUCCESS_EXIT_CODE);
    if (firstFailedExitCode !== undefined) throw new CommanderError(firstFailedExitCode, "thinFactory.stepFailed", `${steps.join(", ")} failed`);
  }

  private async runStep(step: StepName, stepRunner: StepRunner, context: StepRunContext, command: Command): Promise<number> {
    try {
      return await this.runGuardedStep(step, stepRunner, context, command);
    } catch (error) {
      if (error instanceof CommanderError) throw error;
      command.error(`error: ${ThinFactoryCommandLine.messageOf(error)}`, { code: "thinFactory.stepErrored" });
    }
  }

  private async runGuardedStep(step: StepName, stepRunner: StepRunner, context: StepRunContext, command: Command): Promise<number> {
    if (step === "gate") {
      const gateStepRunner = ThinFactoryCommandLine.gateStepRunnerOf(stepRunner, context, command);
      return this.exitCodeOfGate(await gateStepRunner.run(context), command);
    }
    if (step !== "build") return ThinFactoryCommandLine.exitCodeOf(await stepRunner.run(step, context), command);
    const buildStepRunner = ThinFactoryCommandLine.buildStepRunnerOf(stepRunner, context, command);
    return this.exitCodeOfBuild(await buildStepRunner.run(context), command);
  }

  private exitCodeOfGate(outcome: GateRunOutcome, command: Command): number {
    if (outcome.kind !== "waiting" && outcome.kind !== "skipped") return ThinFactoryCommandLine.exitCodeOf(outcome, command);
    this.output.write(`gate: ${outcome.kind}, ${outcome.reason}\n`);
    return ThinFactoryCommandLine.SUCCESS_EXIT_CODE;
  }

  private exitCodeOfBuild(outcome: BuildRunOutcome, command: Command): number {
    if (outcome.kind !== "idle") return ThinFactoryCommandLine.exitCodeOf(outcome.agentOutcome, command);
    this.output.write(`build: idle, ${outcome.reason}\n`);
    return ThinFactoryCommandLine.SUCCESS_EXIT_CODE;
  }

  private static buildStepRunnerOf(stepRunner: StepRunner, context: StepRunContext, command: Command): BuildStepRunner {
    const apiKeyValue = context.environment[ThinFactoryCommandLine.LINEAR_API_KEY_VARIABLE];
    const apiKey = apiKeyValue === "" ? undefined : apiKeyValue;
    const team = context.config.tracker?.team;
    const isBuildConfigured = apiKey !== undefined && team !== undefined;
    if (!isBuildConfigured) {
      const settings = [
        { name: ThinFactoryCommandLine.LINEAR_API_KEY_VARIABLE, isSet: apiKey !== undefined },
        { name: "tracker.team", isSet: team !== undefined },
      ];
      const missingSettings = settings.filter((setting) => !setting.isSet).map((setting) => setting.name);
      command.error(`error: build needs ${missingSettings.join(", ")}`, { code: "thinFactory.buildUnconfigured" });
    }
    const client = new LinearGuardClient({ apiKey, fetchImplementation: fetch, thinFactoryDirectory: context.thinFactoryDirectory });
    return new BuildStepRunner({
      stepRunner,
      capsSnapshotReader: new CapsSnapshotReader(new LinearStatusCounter(client, team), () => new Date()),
      pickReader: new LinearPickSnapshotReader(client, team),
      issueClaim: new LinearIssueClaim(client, team),
    });
  }

  private static gateStepRunnerOf(stepRunner: StepRunner, context: StepRunContext, command: Command): GateStepRunner {
    const tokenValue = context.environment[ThinFactoryCommandLine.GITHUB_TOKEN_VARIABLE];
    const token = tokenValue === "" ? undefined : tokenValue;
    const repository = context.config.codeHost?.repository;
    const apiKeyValue = context.environment[ThinFactoryCommandLine.LINEAR_API_KEY_VARIABLE];
    const apiKey = apiKeyValue === "" ? undefined : apiKeyValue;
    const team = context.config.tracker?.team;
    const isGateConfigured = token !== undefined && repository !== undefined && apiKey !== undefined && team !== undefined;
    if (!isGateConfigured) {
      const settings = [
        { name: ThinFactoryCommandLine.GITHUB_TOKEN_VARIABLE, isSet: token !== undefined },
        { name: "code_host.repository", isSet: repository !== undefined },
        { name: ThinFactoryCommandLine.LINEAR_API_KEY_VARIABLE, isSet: apiKey !== undefined },
        { name: "tracker.team", isSet: team !== undefined },
      ];
      const missingSettings = settings.filter((setting) => !setting.isSet).map((setting) => setting.name);
      command.error(`error: gate needs ${missingSettings.join(", ")}`, { code: "thinFactory.gateUnconfigured" });
    }
    const githubClient = new GithubGuardClient({ repository, token, fetchImplementation: fetch });
    const linearClient = new LinearGuardClient({ apiKey, fetchImplementation: fetch, thinFactoryDirectory: context.thinFactoryDirectory });
    return new GateStepRunner({
      stepRunner,
      gateRoundReader: new GithubGateRoundReader(githubClient),
      pullRequestHeadReader: new GithubPullRequestHeadReader(githubClient),
      issueStatusReader: new LinearIssueStatusReader(linearClient),
    });
  }

  private static messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }

  private static pullRequestNumberOf(value: string): number {
    const pullRequestNumber = Number(value);
    const isPullRequestNumber = Number.isSafeInteger(pullRequestNumber) && pullRequestNumber > 0;
    if (!isPullRequestNumber) throw new InvalidArgumentError("a PR number is a positive whole number");
    return pullRequestNumber;
  }

  private static dispatchEventOf(step: StepName, options: RunOptions): DispatchEvent {
    const issueFact = options.issue === undefined ? {} : { issue: options.issue };
    const pullRequestFact = options.pr === undefined ? {} : { pullRequestNumber: options.pr };
    return { kind: "dispatch", step, ...issueFact, ...pullRequestFact };
  }

  private static localEventOf(eventKind: ThinFactoryEventKind, options: LocalEventOptions, command: Command): ThinFactoryEvent {
    const result = LocalEntry.eventOf(eventKind, options);
    if (result.built) return result.event;
    command.error(`error: ${eventKind} needs ${result.missingOptions.join(", ")}`, { code: "thinFactory.missingEventOption" });
  }

  private static pinnedConfigOf(config: ProjectConfig, command: Command): PinnedProjectConfig {
    const { thinFactoryVersion } = config;
    if (thinFactoryVersion !== undefined) return { ...config, thinFactoryVersion };
    command.error(`error: thin-factory workflow github needs thin_factory_version in ${ProjectConfigLoader.CONFIG_PATH}`, { code: "thinFactory.unpinnedThinFactoryVersion" });
  }

  private static githubActionsRun(command: Command): GithubActionsRun {
    const result = GithubActionsEntry.runOf(process.env);
    if (result.found) return result.run;
    command.error(`error: thin-factory entry github needs ${result.missingVariables.join(", ")}`, { code: "thinFactory.missingGithubVariable" });
  }

  private static async projectConfig(command: Command): Promise<ProjectConfig> {
    const result = await ProjectConfigLoader.load(process.cwd());
    if (result.valid) return result.config;
    const problemLines = result.problems.map((problem) => `config invalid: ${problem}`);
    command.error(problemLines.join("\n"), { exitCode: ThinFactoryCommandLine.CONFIG_INVALID_EXIT_CODE, code: "thinFactory.configInvalid" });
  }

  private static routerOf(config: ProjectConfig): Router {
    return new Router(config.routeTable, ThinFactoryCommandLine.roleDirectoryOf(config));
  }

  private static roleDirectoryOf(config: ProjectConfig): RoleDirectory {
    const continuousIntegration = config.ciWorkflows.length === 0 ? "absent" : "present";
    return { owners: config.owners, builder: config.identities?.builder, continuousIntegration };
  }

  private static exitCodeOf(outcome: AgentRunOutcome, command: Command): number {
    switch (outcome.kind) {
      case "succeeded":
        return ThinFactoryCommandLine.SUCCESS_EXIT_CODE;
      case "failed":
        return outcome.exitCode;
      case "timed-out":
        return ThinFactoryCommandLine.TIMED_OUT_EXIT_CODE;
      case "harness-not-found":
        command.error(`error: ${outcome.command} not found on PATH`, { exitCode: ThinFactoryCommandLine.HARNESS_NOT_FOUND_EXIT_CODE, code: "thinFactory.harnessNotFound" });
    }
  }
}
