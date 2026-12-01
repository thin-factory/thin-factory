export interface HarnessRequest {
  readonly prompt: string;
  readonly workingDirectory: string;
}

export interface HarnessResult {
  readonly succeeded: boolean;
  readonly output: string;
}

export interface Harness {
  run(request: HarnessRequest): Promise<HarnessResult>;
}
