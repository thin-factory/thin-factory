import { appendFile } from "node:fs/promises";
import type { StepStarter, StepStartRequest } from "./step-starter.ts";

export class GithubOutputStepStarter implements StepStarter {
  static readonly STEP_OUTPUT = "start_step";

  static readonly ISSUE_OUTPUT = "start_issue";

  private readonly outputFilePath: string;

  constructor(outputFilePath: string) {
    this.outputFilePath = outputFilePath;
  }

  async start(requests: readonly StepStartRequest[]): Promise<void> {
    for (const request of requests) await appendFile(this.outputFilePath, GithubOutputStepStarter.outputLinesOf(request));
  }

  private static outputLinesOf(request: StepStartRequest): string {
    const stepLine = `${GithubOutputStepStarter.STEP_OUTPUT}=${request.step}\n`;
    const issueLine = request.issue === undefined ? "" : `${GithubOutputStepStarter.ISSUE_OUTPUT}=${request.issue}\n`;
    return `${stepLine}${issueLine}`;
  }
}
