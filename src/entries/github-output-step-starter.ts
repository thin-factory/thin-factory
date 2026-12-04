import { appendFile } from "node:fs/promises";
import type { StepStarter, StepStartRequest } from "./step-starter.ts";

export class GithubOutputStepStarter implements StepStarter {
  private static readonly STEP_OUTPUT = "start_step";

  private static readonly ISSUE_OUTPUT = "start_issue";

  private readonly outputFilePath: string;

  constructor(outputFilePath: string) {
    this.outputFilePath = outputFilePath;
  }

  async start(request: StepStartRequest): Promise<void> {
    const stepLine = `${GithubOutputStepStarter.STEP_OUTPUT}=${request.step}\n`;
    const issueLine = request.issue === undefined ? "" : `${GithubOutputStepStarter.ISSUE_OUTPUT}=${request.issue}\n`;
    await appendFile(this.outputFilePath, `${stepLine}${issueLine}`);
  }
}
