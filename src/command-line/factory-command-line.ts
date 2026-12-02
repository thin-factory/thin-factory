import { Command, CommanderError } from "commander";

export interface CommandLineOutput {
  write(text: string): void;
}

export class FactoryCommandLine {
  private static readonly SUCCESS_EXIT_CODE = 0;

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
    return new Command("factory")
      .exitOverride()
      .configureOutput({ writeOut: (text) => { this.output.write(text); } });
  }
}
