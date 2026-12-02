import { Command, Option } from "commander";
import type { AgentBuildReport } from "../steps/build-agent.ts";
import type { BuildFinishOutcome, BuildStartOutcome } from "../steps/build-step.ts";
import type { BuildHandoff } from "./build-handoff.ts";
import { StartedBuildFile } from "./started-build-file.ts";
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

type BuildCompositionRoot = Pick<CompositionRoot, "buildStep" | "buildAgent" | "buildHandoff">;

export class FactoryProgram {
  private static readonly STARTED_BUILD_OPTION = "--started-build <path>";
  private static readonly HANDOFF_OPTION = "--handoff <directory>";

  static create(compositionRoot: BuildCompositionRoot): Command {
    const program = new Command("factory").description("Run the Factory's Main Loop steps for this Project.");
    FactoryProgram.addBuildCommand(program, compositionRoot);
    return program;
  }

  private static addBuildCommand(program: Command, compositionRoot: BuildCompositionRoot): void {
    const build = program.command("build").description("Build the top Ready Issue into a PR, in three jobs.");
    build
      .command("start")
      .description("Move the top Ready Issue to Building and record the started Build. Needs the Provider secrets.")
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
        const report = await (await compositionRoot.buildAgent()).run(startedBuild.issue, startedBuild.branch);
        await compositionRoot.buildHandoff(options.handoff).write(report);
        FactoryProgram.write(program, `Handed off the Build of ${startedBuild.issue.identifier}: ${report.kind}`);
      });
    build
      .command("finish")
      .description("Open the PR from the handed-off branch and move the Issue to In Review, or return it to Backlog. Needs the Provider secrets.")
      .requiredOption(FactoryProgram.STARTED_BUILD_OPTION, "started Build recorded by build start")
      .requiredOption(FactoryProgram.HANDOFF_OPTION, "directory written by build agent")
      .addOption(
        new Option("--agent-job-result <result>", "how the agent job ended, from needs.agent.result").choices(AGENT_JOB_RESULTS).makeOptionMandatory(),
      )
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
    return `Started the Build of ${outcome.startedBuild.issue.identifier} on ${outcome.startedBuild.branch}`;
  }

  private static describeFinish(outcome: BuildFinishOutcome): string {
    if (outcome.kind === "returned") return `Returned ${outcome.issue.identifier} to Backlog: ${outcome.reason}`;
    return `Built ${outcome.issue.identifier} into PR #${String(outcome.pullRequest.number)}: ${outcome.pullRequest.url}`;
  }

  private static write(program: Command, line: string): void {
    program.configureOutput().writeOut?.(`${line}\n`);
  }
}
