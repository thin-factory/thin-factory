import { appendFile } from "node:fs/promises";
import type { StepStarter, StepStartRequest } from "./step-starter.ts";

export class GithubOutputStepStarter implements StepStarter {
  static readonly START_REQUESTS_OUTPUT = "start_requests";

  readonly startsSeparateRuns = true;

  private readonly outputFilePath: string;

  constructor(outputFilePath: string) {
    this.outputFilePath = outputFilePath;
  }

  async start(requests: readonly StepStartRequest[]): Promise<void> {
    if (requests.length === 0) return;
    await appendFile(this.outputFilePath, `${GithubOutputStepStarter.START_REQUESTS_OUTPUT}=${JSON.stringify(requests)}\n`);
  }
}
