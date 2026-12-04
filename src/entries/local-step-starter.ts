import type { CommandLineOutput } from "../command-line/thin-factory-command-line.ts";
import type { StepStarter, StepStartRequest } from "./step-starter.ts";

export class LocalStepStarter implements StepStarter {
  private readonly output: CommandLineOutput;

  constructor(output: CommandLineOutput) {
    this.output = output;
  }

  start(request: StepStartRequest): Promise<void> {
    const issueOption = request.issue === undefined ? "" : ` --issue ${request.issue}`;
    this.output.write(`${request.step} due: thin-factory run ${request.step}${issueOption}\n`);
    return Promise.resolve();
  }
}
