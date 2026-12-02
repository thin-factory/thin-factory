import { Command, InvalidArgumentError, Option } from "commander";
import { ProjectConfigLoader } from "../config/project-config.ts";
import { FactoryBranch } from "../domain/factory-branch.ts";
import type { AgentBuildReport } from "../steps/build-agent.ts";
import type { BuildFinishOutcome, BuildStartOutcome } from "../steps/build-step.ts";
import type { InitOptions, InitOutcome } from "../steps/init-step.ts";
import type { GateFinishOutcome, GateStartOutcome, StartedGate } from "../steps/gate-step.ts";
import type { MainMovedOutcome } from "../steps/main-moved-step.ts";
import type { OwnerDecisionStepOutcome } from "../steps/owner-decision-step.ts";
import type { ReviewabilityResult } from "../steps/reviewability-result.ts";
import type { TriageResult } from "../steps/triage-result.ts";
import type { TriageFinishOutcome, TriageStartOutcome } from "../steps/triage-step.ts";
import type { BuildHandoff } from "./build-handoff.ts";
import type { GateHandoff } from "./gate-handoff.ts";
import { StartedBuildFile } from "./started-build-file.ts";
import { StartedGateFile } from "./started-gate-file.ts";
import { StartedTriageFile } from "./started-triage-file.ts";
import type { TriageHandoff } from "./triage-handoff.ts";
import { TriageInputFile } from "./triage-input-file.ts";
import type { CompositionRoot } from "./composition-root.ts";

interface StartedBuildOptions {
  readonly startedBuild: string;
}

interface HandoffOptions extends StartedBuildOptions {
  readonly handoff: string;
}

const AGENT_JOB_RESULTS = ["success", "failure", "cancelled", "skipped"] as const;
type AgentJobResult = (typeof AGENT_JOB_RESULTS)[number];

interface FinishOptions extends HandoffOptions {
  readonly agentJobResult: AgentJobResult;
}

interface StartedGateOptions {
  readonly startedGate: string;
}

interface GateStartOptions extends StartedGateOptions {
  readonly pullRequest: number;
}

interface GateHandoffOptions extends StartedGateOptions {
  readonly handoff: string;
}

interface GateAgentOptions extends GateHandoffOptions {
  readonly pullRequestCheckout: string;
}

interface GateFinishOptions extends GateHandoffOptions {
  readonly agentJobResult: AgentJobResult;
}

interface StartedTriageOptions {
  readonly startedTriage: string;
}

interface TriageInputOptions {
  readonly input: string;
}

interface TriageStartOptions extends StartedTriageOptions, TriageInputOptions {}

interface TriageAgentOptions extends TriageInputOptions {
  readonly handoff: string;
}

interface TriageFinishOptions extends StartedTriageOptions {
  readonly handoff: string;
  readonly agentJobResult: AgentJobResult;
}

interface InitCommandOptions {
  readonly team: string;
  readonly repository: string;
}

interface OwnerDecisionOptions {
  readonly pullRequest: number;
}

type InitCompositionRoot = Pick<CompositionRoot, "initStep">;
type TriageCompositionRoot = Pick<CompositionRoot, "triageStep" | "triageAgent" | "triageHandoff">;
type BuildCompositionRoot = Pick<CompositionRoot, "buildStep" | "buildAgent" | "buildHandoff">;
type GateCompositionRoot = Pick<CompositionRoot, "gateStep" | "reviewabilityAgent" | "gateHandoff">;
type OwnerDecisionCompositionRoot = Pick<CompositionRoot, "ownerDecisionStep">;
type MainMovedCompositionRoot = Pick<CompositionRoot, "mainMovedStep">;

export class FactoryProgram {
  private static readonly STARTED_BUILD_OPTION = "--started-build <path>";
  private static readonly HANDOFF_OPTION = "--handoff <directory>";
  private static readonly STARTED_GATE_OPTION = "--started-gate <path>";
  private static readonly STARTED_TRIAGE_OPTION = "--started-triage <path>";
  private static readonly TRIAGE_INPUT_OPTION = "--input <path>";
  private static readonly PULL_REQUEST_NUMBER_PATTERN = /^[1-9]\d*$/;
  private static readonly REPOSITORY_PATTERN = /^[\w.-]+\/[\w.-]+$/;

  static create(
    compositionRoot: InitCompositionRoot &
      TriageCompositionRoot &
      BuildCompositionRoot &
      GateCompositionRoot &
      OwnerDecisionCompositionRoot &
      MainMovedCompositionRoot,
  ): Command {
    const program = new Command("factory").description("Run the Factory's Main Loop steps for this Project.");
    FactoryProgram.addTriageCommand(program, compositionRoot);
    FactoryProgram.addBuildCommand(program, compositionRoot);
    FactoryProgram.addGateCommand(program, compositionRoot);
    FactoryProgram.addOwnerDecisionCommand(program, compositionRoot);
    FactoryProgram.addMainMovedCommand(program, compositionRoot);
    FactoryProgram.addInitCommand(program, compositionRoot);
    return program;
  }

  private static addInitCommand(program: Command, compositionRoot: InitCompositionRoot): void {
    program
      .command("init")
      .description(
        "Prepare this Project for the Factory: write .factory/config.json and .factory/guidance.md unless present, and create the Statuses and Factory labels the Linear team lacks, and print the gh commands that keep the Provider secrets in the factory Environment. Needs only LINEAR_API_KEY.",
      )
      .requiredOption("--team <key>", "key of the Project's Linear team")
      .requiredOption("--repository <owner/name>", "the Project's GitHub repository", (value: string) => FactoryProgram.repository(value))
      .action(async (commandOptions: InitCommandOptions) => {
        const options = { teamKey: commandOptions.team, repository: commandOptions.repository };
        const outcome = await compositionRoot.initStep(options.teamKey).run(options);
        for (const line of FactoryProgram.describeInit(options, outcome)) FactoryProgram.write(program, line);
      });
  }

  private static repository(value: string): string {
    if (!FactoryProgram.REPOSITORY_PATTERN.test(value)) throw new InvalidArgumentError("Not an owner/name GitHub repository.");
    return value;
  }

  private static describeInit(options: InitOptions, outcome: InitOutcome): string[] {
    const teamName = `The Linear team ${options.teamKey}`;
    const configLine = outcome.configWritten
      ? `Wrote ${ProjectConfigLoader.CONFIG_PATH} for ${options.teamKey} and ${options.repository}; fill in its owners and checkCommands`
      : `Kept the existing ${ProjectConfigLoader.CONFIG_PATH}`;
    const statusesLine =
      outcome.createdStatuses.length === 0 ? `${teamName} has every Factory Status` : `Created the Linear workflow states ${outcome.createdStatuses.join(", ")}`;
    const labelsLine = outcome.createdLabels.length === 0 ? `${teamName} has every Factory label` : `Created the Linear labels ${outcome.createdLabels.join(", ")}`;
    return [
      configLine,
      statusesLine,
      labelsLine,
      "Run these with gh, as someone allowed to change the repository's settings, to keep the Provider secrets in the factory Environment:",
      ...outcome.secretSetupCommands.map((command) => `  ${command}`),
      "Make FACTORY_GITHUB_TOKEN a fine-grained token or GitHub App token without Workflows write permission.",
    ];
  }

  private static addTriageCommand(program: Command, compositionRoot: TriageCompositionRoot): void {
    const triage = program.command("triage").description("Triage the Backlog Issues and ready the ones that meet the Ready bar, in three jobs.");
    triage
      .command("start")
      .description("Record the started Triage of the Backlog Issues and the input for the Triage agent. Needs the Provider secrets.")
      .requiredOption(FactoryProgram.STARTED_TRIAGE_OPTION, "file to record the started Triage in")
      .requiredOption(FactoryProgram.TRIAGE_INPUT_OPTION, "file to write the Triage input to")
      .action(async (options: TriageStartOptions) => {
        const outcome = await (await compositionRoot.triageStep()).start();
        if (outcome.kind === "started") {
          await StartedTriageFile.write(options.startedTriage, outcome.startedTriage);
          await TriageInputFile.write(options.input, outcome.input);
        }
        FactoryProgram.write(program, FactoryProgram.describeTriageStart(outcome));
      });
    triage
      .command("agent")
      .description("Run the Triage agent on the Triage input and hand off its proposals. Needs only the Harness credential.")
      .requiredOption(FactoryProgram.TRIAGE_INPUT_OPTION, "Triage input written by triage start")
      .requiredOption(FactoryProgram.HANDOFF_OPTION, "directory to write the proposals to")
      .action(async (options: TriageAgentOptions) => {
        const input = await TriageInputFile.read(options.input);
        const result = await compositionRoot.triageAgent().run(input);
        await compositionRoot.triageHandoff(options.handoff).write(result);
        FactoryProgram.write(program, `Handed off the Triage of ${FactoryProgram.backlogIssueCount(input.issues.length)}: ${result.kind}`);
      });
    triage
      .command("finish")
      .description("Apply the handed-off proposals to the started Triage's Issues still in Backlog, within the Triage rules. Writes nothing and fails unless the agent job handed off proposals. Needs the Provider secrets.")
      .requiredOption(FactoryProgram.STARTED_TRIAGE_OPTION, "started Triage recorded by triage start")
      .requiredOption(FactoryProgram.HANDOFF_OPTION, "directory written by triage agent")
      .addOption(FactoryProgram.agentJobResultOption())
      .action(async (options: TriageFinishOptions) => {
        const startedTriage = await StartedTriageFile.read(options.startedTriage);
        const result = await FactoryProgram.triageResult(options.agentJobResult, compositionRoot.triageHandoff(options.handoff));
        const outcome = await (await compositionRoot.triageStep()).finish(startedTriage, result);
        FactoryProgram.write(program, FactoryProgram.describeTriageFinish(outcome));
      });
  }

  private static async triageResult(agentJobResult: AgentJobResult, handoff: TriageHandoff): Promise<TriageResult> {
    if (agentJobResult !== "success") return { kind: "failed", report: `The Triage agent job ended with result ${agentJobResult}, so its handoff was not read.` };
    return handoff.readResult();
  }

  private static describeTriageFinish(outcome: TriageFinishOutcome): string {
    if (outcome.triaged.length === 0) return "Triaged no Issue";
    return `Triaged ${outcome.triaged.map((issue) => issue.identifier).join(", ")}`;
  }

  private static describeTriageStart(outcome: TriageStartOutcome): string {
    if (outcome.kind === "idle") return `Triage idle: ${outcome.reason}`;
    return `Started the Triage of ${FactoryProgram.backlogIssueCount(outcome.startedTriage.issueIds.length)}`;
  }

  private static backlogIssueCount(count: number): string {
    if (count === 1) return "1 Backlog Issue";
    return `${String(count)} Backlog Issues`;
  }

  private static addOwnerDecisionCommand(program: Command, compositionRoot: OwnerDecisionCompositionRoot): void {
    program
      .command("owner-decision")
      .description(
        "Act on the Owner Decision on a Factory PR: merge it on an approval of a head the Gate passed and set its Issue to Done, close it on /reimplement and return its Issue to Ready, or close it on /reject or an Owner's close and cancel its Issue. A PR merged without the Factory sets its Issue to Done. Needs the Provider secrets.",
      )
      .requiredOption("--pull-request <number>", "number of the PR to decide on", (value: string) => FactoryProgram.pullRequestNumber(value))
      .action(async (options: OwnerDecisionOptions) => {
        const outcome = await (await compositionRoot.ownerDecisionStep()).run(options.pullRequest);
        FactoryProgram.write(program, FactoryProgram.describeOwnerDecision(options.pullRequest, outcome));
      });
  }

  private static describeOwnerDecision(pullRequestNumber: number, outcome: OwnerDecisionStepOutcome): string {
    const pullRequest = `PR #${String(pullRequestNumber)}`;
    if (outcome.kind === "no-decision") return `No Owner Decision to act on for ${pullRequest}`;
    if (outcome.kind === "waiting-for-gate") return `An Owner approved ${pullRequest}, but the Gate has not passed its head; commented and waiting`;
    if (outcome.kind === "rejected") return `${pullRequest} is closed on an Owner reject; ${outcome.issue.identifier} is Canceled`;
    if (outcome.kind === "merge-recorded") return `${pullRequest} is merged; recorded ${outcome.issue.identifier} as Done`;
    if (outcome.kind === "reimplemented") return `Closed ${pullRequest} and deleted its branch on an Owner /reimplement; ${outcome.issue.identifier} is Ready for a fresh Build`;
    return `Merged ${pullRequest} on an Owner approval; ${outcome.issue.identifier} is Done`;
  }

  private static addMainMovedCommand(program: Command, compositionRoot: MainMovedCompositionRoot): void {
    program
      .command("main-moved")
      .description(
        "Merge the default branch into each Factory PR whose Issue is In Review or Ready after it moved, so its Gate runs on it. A PR that conflicts fails its Gate round and returns its Issue to Ready, or to the Owner on the last round. Runs no Project code, and fails after trying every PR if any update failed. Needs the Provider secrets.",
      )
      .action(async () => {
        const outcome = await (await compositionRoot.mainMovedStep()).run();
        for (const line of FactoryProgram.describeMainMoved(outcome)) FactoryProgram.write(program, line);
        if (outcome.failed.length > 0) throw new Error(`Could not update ${FactoryProgram.factoryPullRequestCount(outcome.failed.length)}.`);
      });
  }

  private static describeMainMoved(outcome: MainMovedOutcome): string[] {
    const lines = [
      ...outcome.updated.map((pullRequest) => `Merged the default branch into PR #${String(pullRequest.number)}`),
      ...outcome.conflicted.map((pullRequest) => `PR #${String(pullRequest.number)} conflicts with the default branch; failed its Gate round`),
      ...outcome.escalated.map((pullRequest) => {
        const identifier = FactoryBranch.issueIdentifier(pullRequest.branch) ?? pullRequest.branch;
        return `PR #${String(pullRequest.number)} conflicts with the default branch on the last Gate round; closed it and returned ${identifier} to Backlog for the Owner`;
      }),
      ...outcome.failed.map(({ pullRequest, reason }) => `Could not update PR #${String(pullRequest.number)}: ${reason}`),
    ];
    if (lines.length === 0) return ["No Factory PR waits for the default branch"];
    return lines;
  }

  private static factoryPullRequestCount(count: number): string {
    if (count === 1) return "1 Factory PR";
    return `${String(count)} Factory PRs`;
  }

  private static addGateCommand(program: Command, compositionRoot: GateCompositionRoot): void {
    const gate = program.command("gate").description("Gate a Factory PR on its checks and the Reviewability Check, in three jobs.");
    gate
      .command("start")
      .description("Fail the Gate on failed checks, or record the started Gate for the Reviewability Check. Needs the Provider secrets.")
      .requiredOption("--pull-request <number>", "number of the PR to gate", (value: string) => FactoryProgram.pullRequestNumber(value))
      .requiredOption(FactoryProgram.STARTED_GATE_OPTION, "file to record the started Gate in")
      .action(async (options: GateStartOptions) => {
        const outcome = await (await compositionRoot.gateStep()).start(options.pullRequest);
        if (outcome.kind === "started") await StartedGateFile.write(options.startedGate, outcome.startedGate);
        FactoryProgram.write(program, FactoryProgram.describeGateStart(options.pullRequest, outcome));
      });
    gate
      .command("agent")
      .description("Run the Reviewability Check from the default-branch Project on the started Gate and hand off its result. Needs only the Harness credential.")
      .requiredOption(FactoryProgram.STARTED_GATE_OPTION, "started Gate recorded by gate start")
      .requiredOption("--pull-request-checkout <directory>", "checkout of the PR head, apart from the default-branch Project directory")
      .requiredOption(FactoryProgram.HANDOFF_OPTION, "directory to write the Reviewability result to")
      .action(async (options: GateAgentOptions) => {
        const startedGate = await StartedGateFile.read(options.startedGate);
        const result = await (await compositionRoot.reviewabilityAgent(options.pullRequestCheckout)).run(startedGate);
        await compositionRoot.gateHandoff(options.handoff).write(result);
        FactoryProgram.write(program, `Handed off the Reviewability Check of ${startedGate.issue.identifier}: ${result.verdict}`);
      });
    gate
      .command("finish")
      .description("Record the Gate's verdict from the handed-off result, returning the Issue to Ready on a fail, or to the Owner on the last round. Needs the Provider secrets.")
      .requiredOption(FactoryProgram.STARTED_GATE_OPTION, "started Gate recorded by gate start")
      .requiredOption(FactoryProgram.HANDOFF_OPTION, "directory written by gate agent")
      .addOption(FactoryProgram.agentJobResultOption())
      .action(async (options: GateFinishOptions) => {
        const startedGate = await StartedGateFile.read(options.startedGate);
        const result = await FactoryProgram.reviewabilityResult(options.agentJobResult, compositionRoot.gateHandoff(options.handoff));
        const outcome = await (await compositionRoot.gateStep()).finish(startedGate, result);
        FactoryProgram.write(program, FactoryProgram.describeGateFinish(startedGate, outcome));
      });
  }

  private static async reviewabilityResult(agentJobResult: AgentJobResult, handoff: GateHandoff): Promise<ReviewabilityResult> {
    if (agentJobResult !== "success") return { verdict: "fail", report: `The Reviewability Check did not complete: agent job ${agentJobResult}.` };
    return handoff.readResult();
  }

  private static describeGateFinish(startedGate: StartedGate, outcome: GateFinishOutcome): string {
    const pullRequest = `PR #${String(startedGate.pullRequestNumber)}`;
    if (outcome.kind === "ignored") return `Gate of ${startedGate.issue.identifier} on ${pullRequest} ignored: ${outcome.reason}`;
    if (outcome.kind === "failed") return `Gate failed ${outcome.issue.identifier} on ${pullRequest}; returned it to Ready`;
    if (outcome.kind === "escalated") return `Gate failed ${outcome.issue.identifier} on ${pullRequest} for the last round; closed the PR and returned the Issue to Backlog for the Owner`;
    return `Gate passed ${outcome.issue.identifier} on ${pullRequest} at ${startedGate.headSha}`;
  }

  private static agentJobResultOption(): Option {
    return new Option("--agent-job-result <result>", "how the agent job ended, from needs.agent.result").choices(AGENT_JOB_RESULTS).makeOptionMandatory();
  }

  private static pullRequestNumber(value: string): number {
    if (!FactoryProgram.PULL_REQUEST_NUMBER_PATTERN.test(value)) throw new InvalidArgumentError("Not a PR number.");
    return Number(value);
  }

  private static describeGateStart(pullRequestNumber: number, outcome: GateStartOutcome): string {
    if (outcome.kind === "ignored") return `Gate ignored PR #${String(pullRequestNumber)}: ${outcome.reason}`;
    if (outcome.kind === "failed") return `Gate failed ${outcome.issue.identifier} on its checks; returned it to Ready`;
    if (outcome.kind === "escalated") return `Gate failed ${outcome.issue.identifier} on its checks for the last round; closed PR #${String(pullRequestNumber)} and returned the Issue to Backlog for the Owner`;
    const { issue, headSha } = outcome.startedGate;
    return `Started the Gate of ${issue.identifier} on PR #${String(pullRequestNumber)} at ${headSha}`;
  }

  private static addBuildCommand(program: Command, compositionRoot: BuildCompositionRoot): void {
    const build = program.command("build").description("Build the top Ready Issue into a PR, in three jobs.");
    build
      .command("start")
      .description("Move the top Ready Issue, preferring one with an open PR to fix, to Building and record the started Build. Needs the Provider secrets.")
      .requiredOption(FactoryProgram.STARTED_BUILD_OPTION, "file to record the started Build in")
      .action(async (options: StartedBuildOptions) => {
        const outcome = await (await compositionRoot.buildStep()).start();
        if (outcome.kind === "started") await StartedBuildFile.write(options.startedBuild, outcome.startedBuild);
        FactoryProgram.write(program, FactoryProgram.describeStart(outcome));
      });
    build
      .command("agent")
      .description("Run the Build agent on the started Build and hand off its report and branch. Needs only the Harness credential.")
      .requiredOption(FactoryProgram.STARTED_BUILD_OPTION, "started Build recorded by build start")
      .requiredOption(FactoryProgram.HANDOFF_OPTION, "directory to write the report and branch bundle to")
      .action(async (options: HandoffOptions) => {
        const startedBuild = await StartedBuildFile.read(options.startedBuild);
        const report = await (await compositionRoot.buildAgent()).run(startedBuild);
        await compositionRoot.buildHandoff(options.handoff).write(report);
        FactoryProgram.write(program, `Handed off the Build of ${startedBuild.issue.identifier}: ${report.kind}`);
      });
    build
      .command("finish")
      .description("Open the PR, or push a fix to it, from the handed-off branch and move the Issue to In Review, or return it to Backlog. Needs the Provider secrets.")
      .requiredOption(FactoryProgram.STARTED_BUILD_OPTION, "started Build recorded by build start")
      .requiredOption(FactoryProgram.HANDOFF_OPTION, "directory written by build agent")
      .addOption(FactoryProgram.agentJobResultOption())
      .action(async (options: FinishOptions) => {
        const startedBuild = await StartedBuildFile.read(options.startedBuild);
        const handoff = compositionRoot.buildHandoff(options.handoff);
        const agentReport = await FactoryProgram.agentReport(options.agentJobResult, handoff);
        const outcome = await (await compositionRoot.buildStep()).finish(startedBuild, agentReport, handoff.bundlePath);
        FactoryProgram.write(program, FactoryProgram.describeFinish(outcome));
      });
  }

  private static async agentReport(agentJobResult: AgentJobResult, handoff: BuildHandoff): Promise<AgentBuildReport> {
    if (agentJobResult !== "success") return { kind: "failed", report: `The agent job ended with result ${agentJobResult}, so its handoff was not read.` };
    return handoff.readReport();
  }

  private static describeStart(outcome: BuildStartOutcome): string {
    if (outcome.kind === "idle") return `Build idle: ${outcome.reason}`;
    const { startedBuild } = outcome;
    const buildName = `${startedBuild.issue.identifier} on ${startedBuild.branch}`;
    if (startedBuild.from === "gate") return `Started the fix Build of ${buildName} for PR #${String(startedBuild.pullRequest.number)}`;
    return `Started the Build of ${buildName}`;
  }

  private static describeFinish(outcome: BuildFinishOutcome): string {
    if (outcome.kind === "returned") return `Returned ${outcome.issue.identifier} to Backlog: ${outcome.reason}`;
    return `Built ${outcome.issue.identifier} into PR #${String(outcome.pullRequest.number)}: ${outcome.pullRequest.url}`;
  }

  private static write(program: Command, line: string): void {
    program.configureOutput().writeOut?.(`${line}\n`);
  }
}
