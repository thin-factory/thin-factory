import type { Issue } from "../domain/issue.ts";
import { TriagePolicy, type TriageChanges } from "../domain/triage-policy.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";
import type { TriageResult } from "./triage-result.ts";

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

export interface TriageFinishOutcome {
  readonly triaged: readonly Issue[];
}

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

  async finish(_startedTriage: StartedTriage, result: TriageResult): Promise<TriageFinishOutcome> {
    if (result.kind === "failed") return { triaged: [] };
    const backlogIssues = new Map((await this.ports.tracker.listIssues("Backlog")).map((issue) => [issue.id, issue]));
    const triaged: Issue[] = [];
    for (const proposal of result.proposals) {
      const issue = backlogIssues.get(proposal.issueId);
      if (issue === undefined) continue;
      await this.applyChanges(issue, TriagePolicy.apply(issue, proposal));
      triaged.push(issue);
    }
    return { triaged };
  }

  private async applyChanges(issue: Issue, changes: TriageChanges): Promise<void> {
    const tracker = this.ports.tracker;
    const writesFields = Object.keys(changes.fieldWrites).length > 0;
    if (changes.labels.length > 0) await tracker.addLabels(issue.id, changes.labels);
    if (writesFields) await tracker.updateFields(issue.id, changes.fieldWrites);
    if (changes.rank !== undefined) await tracker.setRank(issue.id, changes.rank);
    if (changes.makeReady) await tracker.setStatus(issue.id, "Ready");
  }

  private inputOf(issues: readonly Issue[]): TriageInput {
    const input = { issues, priorities: this.environment.priorities };
    const guidance = this.environment.guidance;
    if (guidance === undefined) return input;
    return { ...input, guidance };
  }
}
