import { fileURLToPath } from "node:url";
import { Argument, Command, CommanderError } from "commander";
import { AgentRunner, type AgentRunOutcome } from "../agent-run/agent-runner.ts";
import { ProcessRunner } from "../agent-run/process-runner.ts";
import type { ProjectConfig } from "../project-config/project-config.ts";
import { ProjectConfigLoader } from "../project-config/project-config-loader.ts";
import type { DispatchEvent, StepName } from "../routing/factory-event.ts";
import { Router, type RoleDirectory } from "../routing/router.ts";
import { StepRunner } from "../step-run/step-runner.ts";

export interface CommandLineOutput {
  write(text: string): void;
}

interface RouteOptions {
  readonly schedule: string;
}

export class FactoryCommandLine {
  private static readonly SUCCESS_EXIT_CODE = 0;

  private static readonly TIMED_OUT_EXIT_CODE = 1;

  private static readonly CONFIG_INVALID_EXIT_CODE = 1;

  private static readonly ROUTABLE_EVENT_KINDS = ["schedule"];

  private static readonly RUNNABLE_STEPS: readonly StepName[] = ["triage"];

  private static readonly FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

  private readonly output: CommandLineOutput;

  constructor(output: CommandLineOutput) {
    this.output = output;
  }

  async run(argv: readonly string[]): Promise<number> {
    try {
      await this.program().parseAsync(argv, { from: "user" });
      return FactoryCommandLine.SUCCESS_EXIT_CODE;
    } catch (error) {
      if (error instanceof CommanderError) return error.exitCode;
      throw error;
    }
  }

  private program(): Command {
    const program = new Command("factory")
      .exitOverride()
      .configureOutput({ writeOut: (text) => { this.output.write(text); } });
    program
      .command("route")
      .description("print which Steps an event selects, without running them")
      .addArgument(new Argument("<event>", "Factory Event kind").choices(FactoryCommandLine.ROUTABLE_EVENT_KINDS))
      .requiredOption("--schedule <name>", "the schedule that fired")
      .action(async (_eventKind: string, options: RouteOptions, command: Command) => {
        this.printRoute(options, await FactoryCommandLine.projectConfig(command));
      });
    program
      .command("run")
      .description("dispatch a Step and run the Steps it selects in the Project in the current directory")
      .addArgument(new Argument("<step>", "the Step to dispatch").choices(FactoryCommandLine.RUNNABLE_STEPS))
      .action(async (step: StepName, _options: unknown, command: Command) => {
        await this.runDispatchedStep(step, await FactoryCommandLine.projectConfig(command));
      });
    return program;
  }

  private printRoute(options: RouteOptions, config: ProjectConfig): void {
    const decision = new Router(config.routeTable, FactoryCommandLine.roleDirectoryOf(config)).select({ kind: "schedule", schedule: options.schedule });
    this.output.write(`${decision.describe()}\n`);
  }

  private async runDispatchedStep(step: StepName, config: ProjectConfig): Promise<void> {
    const event: DispatchEvent = { kind: "dispatch", step };
    const decision = new Router(config.routeTable, FactoryCommandLine.roleDirectoryOf(config)).select(event);
    this.output.write(`${decision.describe()}\n`);
    const stepRunner = new StepRunner(new AgentRunner(new ProcessRunner()));
    const context = { event, projectDirectory: process.cwd(), factoryDirectory: FactoryCommandLine.FACTORY_DIRECTORY, environment: process.env, config };
    const exitCodes: number[] = [];
    for (const selectedStep of decision.steps) {
      exitCodes.push(FactoryCommandLine.exitCodeOf(await stepRunner.run(selectedStep, context)));
    }
    const firstFailedExitCode = exitCodes.find((exitCode) => exitCode !== FactoryCommandLine.SUCCESS_EXIT_CODE);
    if (firstFailedExitCode !== undefined) throw new CommanderError(firstFailedExitCode, "factory.stepFailed", `${step} failed`);
  }

  private static async projectConfig(command: Command): Promise<ProjectConfig> {
    const result = await ProjectConfigLoader.load(process.cwd());
    if (result.valid) return result.config;
    const problemLines = result.problems.map((problem) => `config invalid: ${problem}`);
    command.error(problemLines.join("\n"), { exitCode: FactoryCommandLine.CONFIG_INVALID_EXIT_CODE, code: "factory.configInvalid" });
  }

  private static roleDirectoryOf(config: ProjectConfig): RoleDirectory {
    const continuousIntegration = config.ciWorkflows.length === 0 ? "absent" : "present";
    return { owners: config.owners, builder: config.identities?.builder, continuousIntegration };
  }

  private static exitCodeOf(outcome: AgentRunOutcome): number {
    switch (outcome.kind) {
      case "succeeded":
        return FactoryCommandLine.SUCCESS_EXIT_CODE;
      case "failed":
        return outcome.exitCode;
      case "timed-out":
        return FactoryCommandLine.TIMED_OUT_EXIT_CODE;
    }
  }
}
