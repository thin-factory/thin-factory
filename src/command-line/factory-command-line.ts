import { Argument, Command, CommanderError } from "commander";
import { RouteTable } from "../routing/route-table.ts";
import { Router } from "../routing/router.ts";

export interface CommandLineOutput {
  write(text: string): void;
}

interface RouteOptions {
  readonly schedule: string;
}

export class FactoryCommandLine {
  private static readonly SUCCESS_EXIT_CODE = 0;

  private static readonly ROUTABLE_EVENT_KINDS = ["schedule"];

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
      .action((_eventKind: string, options: RouteOptions) => {
        this.printRoute(options);
      });
    return program;
  }

  private printRoute(options: RouteOptions): void {
    const decision = new Router(RouteTable.default()).select({ kind: "schedule", schedule: options.schedule });
    this.output.write(`${decision.describe()}\n`);
  }
}
