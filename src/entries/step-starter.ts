import type { StepName } from "../routing/thin-factory-event.ts";

export interface StepStartRequest {
  readonly step: StepName;
  readonly issue?: string;
}

export interface StepStarter {
  readonly startsSeparateRuns: boolean;
  start(requests: readonly StepStartRequest[]): Promise<void>;
}
