import type { CommandLineOutput } from "../command-line/thin-factory-command-line.ts";
import type { StepStarter, StepStartRequest } from "./step-starter.ts";

export class LocalStepStarter implements StepStarter {
  readonly startsSeparateRuns = false;

  private readonly output: CommandLineOutput;

  constructor(output: CommandLineOutput) {
    this.output = output;
  }

  start(requests: readonly StepStartRequest[]): Promise<void> {
    for (const request of requests) this.output.write(LocalStepStarter.dueLineOf(request));
    return Promise.resolve();
  }

  private static dueLineOf(request: StepStartRequest): string {
    const issueOption = request.issue === undefined ? "" : ` --issue ${request.issue}`;
    return `${request.step} due: thin-factory run ${request.step}${issueOption}\n`;
  }
}
