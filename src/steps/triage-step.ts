import type { Issue } from "../domain/issue.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

export interface TriageInput {
  readonly issues: readonly Issue[];
  readonly priorities: readonly string[];
  readonly guidance?: string;
}

export interface StartedTriage {
  readonly issueIds: readonly string[];
  readonly startedAt: string;
}

export type TriageStartOutcome =
  | { readonly kind: "idle"; readonly reason: "no-backlog-issue" }
  | { readonly kind: "started"; readonly startedTriage: StartedTriage; readonly input: TriageInput };

export interface TriageEnvironment extends StepEnvironment {
  readonly priorities: readonly string[];
  readonly guidance?: string;
}

export class TriageStep {
  private readonly ports: StepPorts;
  private readonly environment: TriageEnvironment;

  constructor(ports: StepPorts, environment: TriageEnvironment) {
    this.ports = ports;
    this.environment = environment;
  }

  async start(): Promise<TriageStartOutcome> {
    const startedAt = this.environment.now().toISOString();
    const backlogIssues = await this.ports.tracker.listIssues("Backlog");
    if (backlogIssues.length === 0) return { kind: "idle", reason: "no-backlog-issue" };
    const startedTriage = { issueIds: backlogIssues.map((issue) => issue.id), startedAt };
    return { kind: "started", startedTriage, input: this.inputOf(backlogIssues) };
  }

  private inputOf(issues: readonly Issue[]): TriageInput {
    const input = { issues, priorities: this.environment.priorities };
    const guidance = this.environment.guidance;
    if (guidance === undefined) return input;
    return { ...input, guidance };
  }
}
