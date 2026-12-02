import { FactoryBranch } from "../domain/factory-branch.ts";
import { GateVerdict } from "../domain/gate-verdict.ts";
import type { Issue } from "../domain/issue.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord } from "../domain/run-record.ts";
import type { PullRequest } from "../ports/code-host.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

export type OwnerDecisionStepOutcome =
  | { readonly kind: "no-decision" }
  | { readonly kind: "waiting-for-gate" }
  | { readonly kind: "merged"; readonly issue: Issue }
  | { readonly kind: "merge-recorded"; readonly issue: Issue }
  | { readonly kind: "reimplemented"; readonly issue: Issue }
  | { readonly kind: "rejected"; readonly issue: Issue };

export interface OwnerDecisionEnvironment extends StepEnvironment {
  readonly owners: readonly string[];
}

interface OwnerReimplement {
  readonly pullRequest: PullRequest;
  readonly note: string;
  readonly startedAt: string;
}

interface OwnerReject {
  readonly pullRequest: PullRequest;
  readonly reason: string | undefined;
  readonly startedAt: string;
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
    const isEarlierPullRequest = pullRequest.state !== "open" && (await this.hasNewerPullRequest(pullRequest));
    if (isEarlierPullRequest) return OwnerDecisionStep.NO_DECISION;
    if (pullRequest.state === "merged") return this.recordMerge(issue, pullRequest, startedAt);
    return this.actOnOwnerDecision(issue, pullRequest, startedAt);
  }

  private async actOnOwnerDecision(issue: Issue, pullRequest: PullRequest, startedAt: string): Promise<OwnerDecisionStepOutcome> {
    const decision = await this.ports.codeHost.readOwnerDecision(pullRequest.number, this.environment.owners);
    if (decision === undefined) return OwnerDecisionStep.NO_DECISION;
    if (decision.kind === "reimplement") return this.reimplement(issue, { pullRequest, note: decision.note, startedAt });
    if (decision.kind === "reject") return this.reject(issue, { pullRequest, reason: decision.reason, startedAt });
    if (pullRequest.state !== "open") return OwnerDecisionStep.NO_DECISION;
    const records = await this.ports.tracker.listRunRecords({ issueId: issue.id });
    const approval = { pullRequestNumber: pullRequest.number, headSha: decision.headSha, startedAt };
    if (!GateVerdict.passedFor(records, decision.headSha)) return this.waitForGate(approval);
    return this.merge(issue, approval);
  }

  private async hasNewerPullRequest(pullRequest: PullRequest): Promise<boolean> {
    const branchPullRequests = await this.ports.codeHost.listPullRequestsOn(pullRequest.branch);
    return branchPullRequests.some((branchPullRequest) => branchPullRequest.number > pullRequest.number);
  }

  private async recordMerge(issue: Issue, pullRequest: PullRequest, startedAt: string): Promise<OwnerDecisionStepOutcome> {
    await this.ports.tracker.setStatus(issue.id, "Done");
    const detail = `PR #${String(pullRequest.number)} was merged at ${pullRequest.headSha} without the Factory recording it, so the Issue is Done.`;
    await this.ports.tracker.comment(issue.id, RunComment.format(this.runRecord(startedAt, pullRequest.headSha), detail));
    return { kind: "merge-recorded", issue };
  }

  private async reimplement(issue: Issue, reimplement: OwnerReimplement): Promise<OwnerDecisionStepOutcome> {
    const { pullRequest, note, startedAt } = reimplement;
    const pullRequestName = `PR #${String(pullRequest.number)}`;
    await this.ports.codeHost.closePullRequest(pullRequest.number, { deleteBranch: true });
    await this.ports.tracker.comment(issue.id, OwnerDecisionStep.reimplementNote(pullRequestName, note));
    await this.ports.tracker.setStatus(issue.id, "Ready");
    const detail = `The Owner sent ${pullRequestName} back to be reimplemented, so the Factory closed it, deleted its branch, and the Issue is Ready for a fresh Build.`;
    await this.ports.tracker.comment(issue.id, RunComment.format(this.runRecord(startedAt, pullRequest.headSha), detail));
    return { kind: "reimplemented", issue };
  }

  private static reimplementNote(pullRequestName: string, note: string): string {
    const request = `The Owner sent ${pullRequestName} back to be reimplemented from scratch`;
    if (note === "") return `${request}, with no note.`;
    return `${request}:\n\n${note}`;
  }

  private async reject(issue: Issue, reject: OwnerReject): Promise<OwnerDecisionStepOutcome> {
    const { pullRequest, reason, startedAt } = reject;
    if (pullRequest.state === "open") await this.ports.codeHost.closePullRequest(pullRequest.number);
    await this.ports.tracker.setStatus(issue.id, "Canceled");
    const detail = `The Owner rejected PR #${String(pullRequest.number)} and it is closed, so the Issue is Canceled. ${OwnerDecisionStep.rejectReason(reason)}`;
    await this.ports.tracker.comment(issue.id, RunComment.format(this.runRecord(startedAt, pullRequest.headSha), detail));
    return { kind: "rejected", issue };
  }

  private static rejectReason(reason: string | undefined): string {
    if (reason === undefined) return "No reason given.";
    return `Reason:\n\n${reason}`;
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
