import { Command } from "commander";
import type { CompositionRoot } from "./composition-root.ts";

export class FactoryProgram {
  static create(compositionRoot: Pick<CompositionRoot, "buildStep">): Command {
    const program = new Command("factory").description("Run the Factory's Main Loop steps for this Project.");
    program
      .command("build")
      .description("Build the top Ready Issue into a PR.")
      .action(async () => {
        const step = await compositionRoot.buildStep();
        await step.run();
      });
    return program;
  }
}
