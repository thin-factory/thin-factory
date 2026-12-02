import { FactoryBranch } from "../domain/factory-branch.ts";
import { GateVerdict } from "../domain/gate-verdict.ts";
import type { Issue } from "../domain/issue.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord } from "../domain/run-record.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

export type OwnerDecisionStepOutcome = { readonly kind: "no-decision" } | { readonly kind: "waiting-for-gate" } | { readonly kind: "merged"; readonly issue: Issue };

export interface OwnerDecisionEnvironment extends StepEnvironment {
  readonly owners: readonly string[];
}

interface OwnerApproval {
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly startedAt: string;
}

export class OwnerDecisionStep {
  private static readonly NO_DECISION: OwnerDecisionStepOutcome = { kind: "no-decision" };

  private readonly ports: StepPorts;
  private readonly environment: OwnerDecisionEnvironment;

  constructor(ports: StepPorts, environment: OwnerDecisionEnvironment) {
    this.ports = ports;
    this.environment = environment;
  }

  async run(pullRequestNumber: number): Promise<OwnerDecisionStepOutcome> {
    const startedAt = this.environment.now().toISOString();
    const pullRequest = await this.ports.codeHost.readPullRequest(pullRequestNumber);
    const identifier = FactoryBranch.issueIdentifier(pullRequest.branch);
    if (pullRequest.fromFork || identifier === undefined) return OwnerDecisionStep.NO_DECISION;
    const issue = await this.ports.tracker.findIssue(identifier);
    if (issue === undefined) throw new Error(`No Issue ${identifier} in the Tracker for PR #${String(pullRequestNumber)} on ${pullRequest.branch}.`);
    if (issue.status !== "In Review") return OwnerDecisionStep.NO_DECISION;
    if (pullRequest.state !== "open") return OwnerDecisionStep.NO_DECISION;
    const decision = await this.ports.codeHost.readOwnerDecision(pullRequestNumber, this.environment.owners);
    if (decision === undefined) return OwnerDecisionStep.NO_DECISION;
    const records = await this.ports.tracker.listRunRecords({ issueId: issue.id });
    const approval = { pullRequestNumber, headSha: decision.headSha, startedAt };
    if (!GateVerdict.passedFor(records, decision.headSha)) return this.waitForGate(approval);
    return this.merge(issue, approval);
  }

  private async waitForGate(approval: OwnerApproval): Promise<OwnerDecisionStepOutcome> {
    const { pullRequestNumber, headSha } = approval;
    const body = `The Owner approved ${headSha}, but the Gate has not passed on it, so the Factory did not merge PR #${String(pullRequestNumber)}. Approve again once the Gate passes.`;
    await this.ports.codeHost.commentOnPullRequest(pullRequestNumber, body);
    return { kind: "waiting-for-gate" };
  }

  private async merge(issue: Issue, approval: OwnerApproval): Promise<OwnerDecisionStepOutcome> {
    const { pullRequestNumber, headSha, startedAt } = approval;
    await this.ports.codeHost.mergePullRequest(pullRequestNumber, headSha);
    await this.ports.tracker.setStatus(issue.id, "Done");
    const detail = `The Owner approved PR #${String(pullRequestNumber)} at ${headSha}, so the Factory merged it and the Issue is Done.`;
    await this.ports.tracker.comment(issue.id, RunComment.format(this.runRecord(startedAt, headSha), detail));
    return { kind: "merged", issue };
  }

  private runRecord(startedAt: string, headSha: string): RunRecord {
    const runLink = this.environment.runLink;
    const record: RunRecord = { step: "owner-decision", result: "succeeded", startedAt, endedAt: this.environment.now().toISOString(), headSha };
    if (runLink === undefined) return record;
    return { ...record, runLink };
  }
}
