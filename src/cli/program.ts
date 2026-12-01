import { Command } from "commander";
import type { BuildStepOutcome } from "../steps/build-step.ts";
import type { CompositionRoot } from "./composition-root.ts";

export class FactoryProgram {
  static create(compositionRoot: Pick<CompositionRoot, "buildStep">): Command {
    const program = new Command("factory").description("Run the Factory's Main Loop steps for this Project.");
    program
      .command("build")
      .description("Build the top Ready Issue into a PR.")
      .action(async () => {
        const step = await compositionRoot.buildStep();
        const outcome = await step.run();
        FactoryProgram.write(program, `${FactoryProgram.describeBuild(outcome)}\n`);
      });
    return program;
  }

  private static describeBuild(outcome: BuildStepOutcome): string {
    if (outcome.kind === "idle") return `Build idle: ${outcome.reason}`;
    return `Built ${outcome.issue.identifier} into PR #${String(outcome.pullRequest.number)}: ${outcome.pullRequest.url}`;
  }

  private static write(program: Command, text: string): void {
    program.configureOutput().writeOut?.(text);
  }
}
