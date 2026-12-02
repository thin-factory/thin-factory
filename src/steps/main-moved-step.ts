import { FactoryBranch } from "../domain/factory-branch.ts";
import type { Issue, IssueStatus } from "../domain/issue.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord } from "../domain/run-record.ts";
import type { PullRequest } from "../ports/code-host.ts";
import { GateStep, type GateFailureOutcome } from "./gate-step.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

type PullRequestUpdateKind = "updated" | "conflicted" | "escalated";

export type MainMovedOutcome = { readonly [kind in PullRequestUpdateKind]: readonly PullRequest[] };

export class MainMovedStep {
  private static readonly WAITING_STATUSES: readonly IssueStatus[] = ["In Review", "Ready"];

  private readonly ports: StepPorts;
  private readonly environment: StepEnvironment;
  private readonly gateStep: GateStep;

  constructor(ports: StepPorts, environment: StepEnvironment) {
    this.ports = ports;
    this.environment = environment;
    this.gateStep = new GateStep(ports, environment);
  }

  async run(): Promise<MainMovedOutcome> {
    const startedAt = this.environment.now().toISOString();
    const pullRequestsByKind: Record<PullRequestUpdateKind, PullRequest[]> = { updated: [], conflicted: [], escalated: [] };
    for (const pullRequest of await this.ports.codeHost.listOpenFactoryPullRequests()) {
      const issue = await this.waitingIssueOf(pullRequest);
      if (issue === undefined) continue;
      pullRequestsByKind[await this.updateFromMain(issue, pullRequest, startedAt)].push(pullRequest);
    }
    return pullRequestsByKind;
  }

  private async updateFromMain(issue: Issue, pullRequest: PullRequest, startedAt: string): Promise<PullRequestUpdateKind> {
    const updateOutcome = await this.ports.codeHost.updatePullRequestFromMain(pullRequest);
    if (updateOutcome === "updated") {
      await this.recordUpdate(issue, pullRequest, startedAt);
      return "updated";
    }
    const gateFailure = await this.failGateOnConflict(issue, pullRequest, startedAt);
    if (gateFailure.kind === "escalated") return "escalated";
    return "conflicted";
  }

  private async failGateOnConflict(issue: Issue, pullRequest: PullRequest, startedAt: string): Promise<GateFailureOutcome> {
    const pullRequestName = `PR #${String(pullRequest.number)}`;
    const report = `${pullRequestName} conflicts with the default branch, so the Factory could not merge it in. Merge the default branch into ${pullRequest.branch}, resolve the conflicts and commit the merge; do not rebase the branch.`;
    return this.gateStep.recordFailure(issue, { pullRequestNumber: pullRequest.number, headSha: pullRequest.headSha, report, startedAt });
  }

  private async waitingIssueOf(pullRequest: PullRequest): Promise<Issue | undefined> {
    const identifier = FactoryBranch.issueIdentifier(pullRequest.branch);
    if (identifier === undefined) return undefined;
    const issue = await this.ports.tracker.findIssue(identifier);
    const isWaiting = issue !== undefined && MainMovedStep.WAITING_STATUSES.includes(issue.status);
    if (!isWaiting) return undefined;
    return issue;
  }

  private async recordUpdate(issue: Issue, pullRequest: PullRequest, startedAt: string): Promise<void> {
    const detail = `The default branch moved, so the Factory merged it into PR #${String(pullRequest.number)} at ${pullRequest.headSha}.`;
    await this.ports.tracker.comment(issue.id, RunComment.format(this.runRecord(startedAt), detail));
  }

  private runRecord(startedAt: string): RunRecord {
    const runLink = this.environment.runLink;
    const record: RunRecord = { step: "main-moved", result: "succeeded", startedAt, endedAt: this.environment.now().toISOString() };
    if (runLink === undefined) return record;
    return { ...record, runLink };
  }
}
