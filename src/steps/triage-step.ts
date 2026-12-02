import type { Issue } from "../domain/issue.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord } from "../domain/run-record.ts";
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

interface AppliedTriage {
  readonly changes: TriageChanges;
  readonly missingLabels: readonly string[];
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

  async finish(startedTriage: StartedTriage, result: TriageResult): Promise<TriageFinishOutcome> {
    if (result.kind === "failed") throw new Error(`The Triage failed, so nothing was written:\n\n${result.report}`);
    const triageableIssues = await this.triageableIssues(startedTriage);
    const triaged: Issue[] = [];
    for (const proposal of result.proposals) {
      const issue = triageableIssues.get(proposal.issueId);
      if (issue === undefined) continue;
      triageableIssues.delete(proposal.issueId);
      const changes = TriagePolicy.apply(issue, proposal);
      if (!TriageStep.touches(changes)) continue;
      const missingLabels = await this.applyChanges(issue, changes);
      await this.postRunComment(issue, startedTriage, { changes, missingLabels });
      triaged.push(issue);
    }
    return { triaged };
  }

  private async triageableIssues(startedTriage: StartedTriage): Promise<Map<string, Issue>> {
    const startedIssueIds = new Set(startedTriage.issueIds);
    const backlogIssues = await this.ports.tracker.listIssues("Backlog");
    return new Map(backlogIssues.filter((issue) => startedIssueIds.has(issue.id)).map((issue) => [issue.id, issue]));
  }

  private static touches(changes: TriageChanges): boolean {
    return TriageStep.writeLines(changes).length > 0 || changes.suggestions.length > 0;
  }

  private static fieldNames(changes: TriageChanges): string[] {
    return Object.keys(changes.fieldWrites);
  }

  private async applyChanges(issue: Issue, changes: TriageChanges): Promise<string[]> {
    const tracker = this.ports.tracker;
    const writesFields = TriageStep.fieldNames(changes).length > 0;
    const missingLabels = changes.labels.length > 0 ? await tracker.addLabels(issue.id, changes.labels) : [];
    if (writesFields) await tracker.updateFields(issue.id, changes.fieldWrites);
    if (changes.rank !== undefined) await tracker.setRank(issue.id, changes.rank);
    if (changes.makeReady) await tracker.setStatus(issue.id, "Ready");
    return missingLabels;
  }

  private async postRunComment(issue: Issue, startedTriage: StartedTriage, appliedTriage: AppliedTriage): Promise<void> {
    const runLink = this.environment.runLink;
    const record: RunRecord = { step: "triage", result: "succeeded", startedAt: startedTriage.startedAt, endedAt: this.environment.now().toISOString() };
    const recordWithLink = runLink === undefined ? record : { ...record, runLink };
    await this.ports.tracker.comment(issue.id, RunComment.format(recordWithLink, TriageStep.detailOf(appliedTriage)));
  }

  private static detailOf(appliedTriage: AppliedTriage): string {
    const { changes, missingLabels } = appliedTriage;
    const addedLabels = changes.labels.filter((label) => !missingLabels.includes(label));
    const missingLabelLine = missingLabels.length > 0 ? [`- Skipped the labels the team lacks: ${missingLabels.join(", ")}.`] : [];
    const writeLines = [...TriageStep.writeLines({ ...changes, labels: addedLabels }), ...missingLabelLine];
    const suggestions = changes.suggestions.length > 0 ? [`Suggestions for the Owner:\n\n${changes.suggestions.join("\n\n")}`] : [];
    return [writeLines.join("\n"), ...suggestions].filter((paragraph) => paragraph !== "").join("\n\n");
  }

  private static writeLines(changes: TriageChanges): string[] {
    const fieldNames = TriageStep.fieldNames(changes);
    return [
      ...(fieldNames.length > 0 ? [`- Wrote the empty fields: ${fieldNames.join(", ")}.`] : []),
      ...(changes.labels.length > 0 ? [`- Added the labels: ${changes.labels.join(", ")}.`] : []),
      ...(changes.rank === undefined ? [] : [`- Set the rank to ${String(changes.rank)}.`]),
      ...(changes.makeReady ? ["- Moved the Issue to Ready."] : []),
    ];
  }

  private inputOf(issues: readonly Issue[]): TriageInput {
    const input = { issues, priorities: this.environment.priorities };
    const guidance = this.environment.guidance;
    if (guidance === undefined) return input;
    return { ...input, guidance };
  }
}
