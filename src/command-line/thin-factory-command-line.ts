import { fileURLToPath } from "node:url";
import { Argument, Command, CommanderError, InvalidArgumentError, Option } from "commander";
import { AgentRunner, type AgentRunOutcome } from "../agent-run/agent-runner.ts";
import { ProcessRunner } from "../agent-run/process-runner.ts";
import { GithubActionsEntry, type GithubActionsRun, type GithubNativeEvent } from "../entries/github-actions-entry.ts";
import { GithubOutputStepStarter } from "../entries/github-output-step-starter.ts";
import { GithubPullRequestLookup } from "../entries/github-pull-request-lookup.ts";
import { GithubWorkflowGenerator, type PinnedProjectConfig } from "../entries/github-workflow-generator.ts";
import { LocalEntry, type LocalEventOptions } from "../entries/local-entry.ts";
import { LocalStepStarter } from "../entries/local-step-starter.ts";
import type { StepStarter, StepStartRequest } from "../entries/step-starter.ts";
import { GithubGateRoundReader } from "../guards/github-gate-round-reader.ts";
import { GithubGuardClient } from "../code-host/github/github-guard-client.ts";
import { GithubStatusLineWriter } from "../code-host/github/github-status-line-writer.ts";
import type { PullRequestStatusLineWriter } from "../code-host/pull-request-status-line-writer.ts";
import { GithubPullRequestHeadReader } from "../guards/github-pull-request-head-reader.ts";
import { CapsSnapshotReader } from "../guards/caps-snapshot-reader.ts";
import type { ProjectConfig } from "../project-config/project-config.ts";
import { ProjectConfigLoader } from "../project-config/project-config-loader.ts";
import { THIN_FACTORY_EVENT_KINDS, STEP_NAMES, type BuildStepName, type DispatchEvent, type ThinFactoryEvent, type ThinFactoryEventKind, type StepName } from "../routing/thin-factory-event.ts";
import { Router, type RoleDirectory, type RoutingDecision } from "../routing/router.ts";
import { BuildStepRunner, type BuildRunOutcome, type ClaimedBuilds } from "../step-run/build-step-runner.ts";
import { BuildStepTrigger } from "../step-run/build-step-trigger.ts";
import { FixStepTrigger } from "../step-run/fix-step-trigger.ts";
import { GateStepRunner, type GateRunOutcome } from "../step-run/gate-step-runner.ts";
import { StepRunner, type StepRunContext } from "../step-run/step-runner.ts";
import { LinearTracker } from "../tracker/linear/linear-tracker.ts";

export interface CommandLineOutput {
  write(text: string): void;
}

interface GithubEntryOptions {
  readonly run?: StepName;
}

interface StepRunResult {
  readonly exitCode: number;
  readonly startRequests: readonly StepStartRequest[];
  readonly dueBuildCheckFailure?: string;
}

interface DueBuildCheck {
  readonly startRequests: readonly StepStartRequest[];
  readonly failure?: string;
}

interface StepRun {
  readonly stepRunner: StepRunner;
  readonly context: StepRunContext;
  readonly claimedBuilds: ClaimedBuilds;
}

interface RunOptions {
  readonly issue?: string;
  readonly pr?: number;
}

export class ThinFactoryCommandLine {
  private static readonly SUCCESS_EXIT_CODE = 0;

  private static readonly TIMED_OUT_EXIT_CODE = 1;

  private static readonly CLAIM_FAILED_EXIT_CODE = 1;

  private static readonly CONFIG_INVALID_EXIT_CODE = 1;

  private static readonly HARNESS_NOT_FOUND_EXIT_CODE = 1;

  private static readonly GITHUB_TOKEN_VARIABLE = "GH_TOKEN";

  private static readonly NO_DUE_BUILD: DueBuildCheck = { startRequests: [] };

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
    await this.runSteps(selectedSteps, decision.event, config, new GithubOutputStepStarter(run.outputPath), command);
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
    await this.runSteps(decision.steps, event, config, new LocalStepStarter(this.output), command);
  }

  private async runSteps(steps: readonly StepName[], event: ThinFactoryEvent, config: ProjectConfig, stepStarter: StepStarter, command: Command): Promise<void> {
    const stepRunner = new StepRunner(new AgentRunner(new ProcessRunner()));
    const context = { event, config, projectDirectory: process.cwd(), thinFactoryDirectory: ThinFactoryCommandLine.THIN_FACTORY_DIRECTORY, environment: process.env };
    const claimedBuilds = ThinFactoryCommandLine.claimedBuildsOf(stepStarter);
    const stepRunResults: StepRunResult[] = [];
    for (const selectedStep of steps) {
      stepRunResults.push(await this.runStep(selectedStep, { stepRunner, context, claimedBuilds }, command));
    }
    await stepStarter.start(stepRunResults.flatMap((stepRunResult) => stepRunResult.startRequests));
    const dueBuildCheckFailure = stepRunResults.map((stepRunResult) => stepRunResult.dueBuildCheckFailure).find((failure) => failure !== undefined);
    if (dueBuildCheckFailure !== undefined) command.error(`error: build due check failed: ${dueBuildCheckFailure}`, { code: "thinFactory.dueBuildCheckFailed" });
    const firstFailedExitCode = stepRunResults.map((stepRunResult) => stepRunResult.exitCode).find((exitCode) => exitCode !== ThinFactoryCommandLine.SUCCESS_EXIT_CODE);
    if (firstFailedExitCode !== undefined) throw new CommanderError(firstFailedExitCode, "thinFactory.stepFailed", `${steps.join(", ")} failed`);
  }

  private static claimedBuildsOf(stepStarter: StepStarter): ClaimedBuilds {
    if (stepStarter.startsSeparateRuns) return "started-separately";
    return "built-here";
  }

  private async runStep(step: StepName, stepRun: StepRun, command: Command): Promise<StepRunResult> {
    try {
      return await this.runGuardedStep(step, stepRun, command);
    } catch (error) {
      if (error instanceof CommanderError) throw error;
      command.error(`error: ${ThinFactoryCommandLine.messageOf(error)}`, { code: "thinFactory.stepErrored" });
    }
  }

  private async runGuardedStep(step: StepName, stepRun: StepRun, command: Command): Promise<StepRunResult> {
    const { stepRunner, context } = stepRun;
    if (step === "gate") {
      const gateStepRunner = ThinFactoryCommandLine.gateStepRunnerOf(stepRunner, context, command);
      const fixStepTrigger = ThinFactoryCommandLine.fixStepTriggerOf(step, context, command);
      const buildStepTrigger = ThinFactoryCommandLine.buildStepTriggerOf(step, context, command);
      const outcome = await gateStepRunner.run(context);
      const fixStartRequests = await ThinFactoryCommandLine.fixStartRequestsAfter(outcome, fixStepTrigger, context);
      const dueBuildCheck = await ThinFactoryCommandLine.dueBuildCheckAfter(outcome, buildStepTrigger, context);
      return ThinFactoryCommandLine.stepRunResultOf(this.exitCodeOfGate(outcome, command), fixStartRequests, dueBuildCheck);
    }
    if (step === "owner-decision") {
      const fixStepTrigger = ThinFactoryCommandLine.fixStepTriggerOf(step, context, command);
      const buildStepTrigger = ThinFactoryCommandLine.buildStepTriggerOf(step, context, command);
      const outcome = await stepRunner.run(step, context);
      const fixStartRequests = await ThinFactoryCommandLine.fixStartRequestsAfter(outcome, fixStepTrigger, context);
      const dueBuildCheck = await ThinFactoryCommandLine.dueBuildCheckAfter(outcome, buildStepTrigger, context);
      return ThinFactoryCommandLine.stepRunResultOf(ThinFactoryCommandLine.exitCodeOf(outcome, command), fixStartRequests, dueBuildCheck);
    }
    if (step === "triage") {
      const buildStepTrigger = ThinFactoryCommandLine.buildStepTriggerOf(step, context, command);
      const outcome = await stepRunner.run(step, context);
      const dueBuildCheck = await ThinFactoryCommandLine.dueBuildCheckAfter(outcome, buildStepTrigger, context);
      return ThinFactoryCommandLine.stepRunResultOf(ThinFactoryCommandLine.exitCodeOf(outcome, command), [], dueBuildCheck);
    }
    const buildStepRunner = ThinFactoryCommandLine.buildStepRunnerOf(step, stepRunner, context, command);
    const outcome = await buildStepRunner.run(context, step, stepRun.claimedBuilds);
    const claimedBuildStartRequests = ThinFactoryCommandLine.buildStartRequestsOf(step, outcome);
    const dueBuildCheck = await ThinFactoryCommandLine.dueBuildCheckAfterBuild(step, outcome, context, command);
    return ThinFactoryCommandLine.stepRunResultOf(this.exitCodeOfBuild(step, outcome, command), claimedBuildStartRequests, dueBuildCheck);
  }

  private static async dueBuildCheckAfterBuild(step: BuildStepName, outcome: BuildRunOutcome, context: StepRunContext, command: Command): Promise<DueBuildCheck> {
    const didBuildCallEnd = step === "build" && outcome.kind === "built";
    if (!didBuildCallEnd) return ThinFactoryCommandLine.NO_DUE_BUILD;
    const buildStepTrigger = ThinFactoryCommandLine.buildStepTriggerOf(step, context, command);
    if (buildStepTrigger === undefined) return ThinFactoryCommandLine.NO_DUE_BUILD;
    return ThinFactoryCommandLine.checkDueBuild(buildStepTrigger, context);
  }

  private static async checkDueBuild(buildStepTrigger: BuildStepTrigger, context: StepRunContext): Promise<DueBuildCheck> {
    try {
      return { startRequests: BuildStepTrigger.startRequestsOf(await buildStepTrigger.decide(context.config)) };
    } catch (error) {
      return { startRequests: [], failure: ThinFactoryCommandLine.messageOf(error) };
    }
  }

  private static stepRunResultOf(exitCode: number, startRequests: readonly StepStartRequest[], dueBuildCheck: DueBuildCheck): StepRunResult {
    const allStartRequests = [...startRequests, ...dueBuildCheck.startRequests];
    if (dueBuildCheck.failure === undefined) return { exitCode, startRequests: allStartRequests };
    return { exitCode, startRequests: allStartRequests, dueBuildCheckFailure: dueBuildCheck.failure };
  }

  private static buildStartRequestsOf(step: BuildStepName, outcome: BuildRunOutcome): readonly StepStartRequest[] {
    const claimedIdentifiers = ThinFactoryCommandLine.claimedIdentifiersOf(outcome);
    return claimedIdentifiers.map((identifier) => ({ step, issue: identifier }));
  }

  private static claimedIdentifiersOf(outcome: BuildRunOutcome): readonly string[] {
    if (outcome.kind === "claimed") return outcome.identifiers;
    if (outcome.kind === "claim-failed") return outcome.claimedIdentifiers;
    return [];
  }

  private static async fixStartRequestsAfter(outcome: GateRunOutcome, fixStepTrigger: FixStepTrigger, context: StepRunContext): Promise<readonly StepStartRequest[]> {
    if (!ThinFactoryCommandLine.didAgentRun(outcome)) return [];
    return FixStepTrigger.startRequestsOf(await fixStepTrigger.decide(context));
  }

  private static async dueBuildCheckAfter(outcome: GateRunOutcome, buildStepTrigger: BuildStepTrigger | undefined, context: StepRunContext): Promise<DueBuildCheck> {
    if (buildStepTrigger === undefined) return ThinFactoryCommandLine.NO_DUE_BUILD;
    if (!ThinFactoryCommandLine.didAgentRun(outcome)) return ThinFactoryCommandLine.NO_DUE_BUILD;
    return ThinFactoryCommandLine.checkDueBuild(buildStepTrigger, context);
  }

  private static didAgentRun(outcome: GateRunOutcome): boolean {
    return outcome.kind === "succeeded" || outcome.kind === "failed" || outcome.kind === "timed-out";
  }

  private exitCodeOfGate(outcome: GateRunOutcome, command: Command): number {
    if (outcome.kind !== "waiting" && outcome.kind !== "skipped") return ThinFactoryCommandLine.exitCodeOf(outcome, command);
    this.output.write(`gate: ${outcome.kind}, ${outcome.reason}\n`);
    return ThinFactoryCommandLine.SUCCESS_EXIT_CODE;
  }

  private exitCodeOfBuild(step: BuildStepName, outcome: BuildRunOutcome, command: Command): number {
    switch (outcome.kind) {
      case "built":
      case "pick-failed":
        return ThinFactoryCommandLine.exitCodeOf(outcome.agentOutcome, command);
      case "idle":
        this.output.write(`${step}: idle, ${outcome.reason}\n`);
        return ThinFactoryCommandLine.SUCCESS_EXIT_CODE;
      case "claimed":
        this.output.write(`${step}: claimed ${outcome.identifiers.join(", ")}\n`);
        return ThinFactoryCommandLine.SUCCESS_EXIT_CODE;
      case "claim-failed":
        this.output.write(`${step}: claimed ${outcome.claimedIdentifiers.join(", ")}, failed to claim ${outcome.failedIdentifier}: ${outcome.reason}\n`);
        return ThinFactoryCommandLine.CLAIM_FAILED_EXIT_CODE;
    }
  }

  private static buildStepRunnerOf(step: BuildStepName, stepRunner: StepRunner, context: StepRunContext, command: Command): BuildStepRunner {
    const trackerResult = LinearTracker.of(context.config, context.environment, context.thinFactoryDirectory);
    if (!trackerResult.configured) command.error(`error: ${step} needs ${trackerResult.missingSettings.join(", ")}`, { code: "thinFactory.buildUnconfigured" });
    const { tracker } = trackerResult;
    return new BuildStepRunner({
      stepRunner,
      capsSnapshotReader: new CapsSnapshotReader(tracker.statusCounter, () => new Date()),
      statusCounter: tracker.statusCounter,
      pickReader: tracker.pickReader,
      issueClaim: tracker.issueClaim,
    });
  }

  private static fixStepTriggerOf(step: StepName, context: StepRunContext, command: Command): FixStepTrigger {
    const trackerResult = LinearTracker.of(context.config, context.environment, context.thinFactoryDirectory);
    if (!trackerResult.configured) command.error(`error: ${step} needs ${trackerResult.missingSettings.join(", ")}`, { code: "thinFactory.trackerUnconfigured" });
    const { tracker } = trackerResult;
    return new FixStepTrigger({
      capsSnapshotReader: new CapsSnapshotReader(tracker.statusCounter, () => new Date()),
      statusCounter: tracker.statusCounter,
      issueStatusReader: tracker.issueStatusReader,
      statusLineWriter: ThinFactoryCommandLine.statusLineWriterOf(context),
    });
  }

  private static buildStepTriggerOf(step: StepName, context: StepRunContext, command: Command): BuildStepTrigger | undefined {
    if (!BuildStepTrigger.startsBuildsBetweenTicks(context.config)) return undefined;
    const trackerResult = LinearTracker.of(context.config, context.environment, context.thinFactoryDirectory);
    if (!trackerResult.configured) command.error(`error: ${step} needs ${trackerResult.missingSettings.join(", ")}`, { code: "thinFactory.trackerUnconfigured" });
    const { statusCounter } = trackerResult.tracker;
    return new BuildStepTrigger({ capsSnapshotReader: new CapsSnapshotReader(statusCounter, () => new Date()), statusCounter });
  }

  private static statusLineWriterOf(context: StepRunContext): PullRequestStatusLineWriter | undefined {
    const token = ThinFactoryCommandLine.githubTokenOf(context);
    const repository = context.config.codeHost?.repository;
    if (token === undefined) return undefined;
    if (repository === undefined) return undefined;
    return new GithubStatusLineWriter(new GithubGuardClient({ repository, token, fetchImplementation: fetch }));
  }

  private static githubTokenOf(context: StepRunContext): string | undefined {
    const tokenValue = context.environment[ThinFactoryCommandLine.GITHUB_TOKEN_VARIABLE];
    if (tokenValue === "") return undefined;
    return tokenValue;
  }

  private static gateStepRunnerOf(stepRunner: StepRunner, context: StepRunContext, command: Command): GateStepRunner {
    const token = ThinFactoryCommandLine.githubTokenOf(context);
    const repository = context.config.codeHost?.repository;
    const trackerResult = LinearTracker.of(context.config, context.environment, context.thinFactoryDirectory);
    const isGateConfigured = token !== undefined && repository !== undefined && trackerResult.configured;
    if (!isGateConfigured) {
      const codeHostSettings = [
        { name: ThinFactoryCommandLine.GITHUB_TOKEN_VARIABLE, isSet: token !== undefined },
        { name: "code_host.repository", isSet: repository !== undefined },
      ];
      const missingCodeHostSettings = codeHostSettings.filter((setting) => !setting.isSet).map((setting) => setting.name);
      const missingTrackerSettings = trackerResult.configured ? [] : trackerResult.missingSettings;
      const missingSettings = [...missingCodeHostSettings, ...missingTrackerSettings];
      command.error(`error: gate needs ${missingSettings.join(", ")}`, { code: "thinFactory.gateUnconfigured" });
    }
    const githubClient = new GithubGuardClient({ repository, token, fetchImplementation: fetch });
    return new GateStepRunner({
      stepRunner,
      gateRoundReader: new GithubGateRoundReader(githubClient),
      pullRequestHeadReader: new GithubPullRequestHeadReader(githubClient),
      issueStatusReader: trackerResult.tracker.issueStatusReader,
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
