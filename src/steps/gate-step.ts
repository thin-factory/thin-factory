import { FactoryBranch } from "../domain/factory-branch.ts";
import type { Issue } from "../domain/issue.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord, RunResult } from "../domain/run-record.ts";
import type { CheckSummary, PullRequest } from "../ports/code-host.ts";
import type { ReviewabilityResult } from "./reviewability-result.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

export interface StartedGate {
  readonly issue: Issue;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly pullRequestBody: string;
  readonly startedAt: string;
}

export type GateStaleReason = "pull-request-closed" | "head-moved" | "issue-not-in-review";

export type GateIgnoredReason = "owner-pull-request" | "fork-pull-request" | "checks-pending" | Exclude<GateStaleReason, "head-moved">;

export type GateStartOutcome =
  | { readonly kind: "ignored"; readonly reason: GateIgnoredReason }
  | { readonly kind: "failed"; readonly issue: Issue; readonly report: string }
  | { readonly kind: "started"; readonly startedGate: StartedGate };

export type GateFinishOutcome =
  | { readonly kind: "ignored"; readonly reason: GateStaleReason }
  | { readonly kind: "passed"; readonly issue: Issue }
  | { readonly kind: "failed"; readonly issue: Issue; readonly report: string };

export interface GateEnvironment extends StepEnvironment {
  readonly ciWorkflow?: string;
}

interface GateFailure {
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly report: string;
  readonly startedAt: string;
}

export class GateStep {
  private static readonly NO_CI_CHECKS: CheckSummary = { state: "passed", summary: "The Project has no CI workflow." };

  private readonly ports: StepPorts;
  private readonly environment: GateEnvironment;

  constructor(ports: StepPorts, environment: GateEnvironment) {
    this.ports = ports;
    this.environment = environment;
  }

  async start(pullRequestNumber: number): Promise<GateStartOutcome> {
    const startedAt = this.environment.now().toISOString();
    const pullRequest = await this.ports.codeHost.readPullRequest(pullRequestNumber);
    if (pullRequest.fromFork) return GateStep.ignored("fork-pull-request");
    if (pullRequest.state !== "open") return GateStep.ignored("pull-request-closed");
    const identifier = FactoryBranch.issueIdentifier(pullRequest.branch);
    if (identifier === undefined) return GateStep.ignored("owner-pull-request");
    const issue = await this.issueOf(identifier, pullRequest);
    if (issue.status !== "In Review") return GateStep.ignored("issue-not-in-review");
    const { headSha } = pullRequest;
    const checks = await this.readChecks(headSha);
    if (checks.state === "pending") return GateStep.ignored("checks-pending");
    if (checks.state === "failed") {
      await this.recordFailure(issue, { pullRequestNumber, headSha, report: checks.summary, startedAt });
      return { kind: "failed", issue, report: checks.summary };
    }
    return { kind: "started", startedGate: { issue, pullRequestNumber, headSha, pullRequestBody: pullRequest.body, startedAt } };
  }

  async finish(startedGate: StartedGate, result: ReviewabilityResult): Promise<GateFinishOutcome> {
    const { issue, pullRequestNumber, headSha, startedAt } = startedGate;
    const staleReason = await this.staleReason(startedGate);
    if (staleReason !== undefined) return { kind: "ignored", reason: staleReason };
    if (result.verdict === "fail") {
      await this.recordFailure(issue, { pullRequestNumber, headSha, report: result.report, startedAt });
      return { kind: "failed", issue, report: result.report };
    }
    const detail = `The Gate passed for PR #${String(pullRequestNumber)} at ${headSha}.`;
    await this.ports.tracker.comment(issue.id, RunComment.format(this.runRecord("succeeded", startedAt, headSha), detail));
    return { kind: "passed", issue };
  }

  private async staleReason(startedGate: StartedGate): Promise<GateStaleReason | undefined> {
    const pullRequest = await this.ports.codeHost.readPullRequest(startedGate.pullRequestNumber);
    if (pullRequest.state !== "open") return "pull-request-closed";
    if (pullRequest.headSha !== startedGate.headSha) return "head-moved";
    const issue = await this.ports.tracker.findIssue(startedGate.issue.identifier);
    if (issue?.status !== "In Review") return "issue-not-in-review";
    return undefined;
  }

  private async recordFailure(issue: Issue, failure: GateFailure): Promise<void> {
    await this.ports.tracker.setStatus(issue.id, "Ready");
    const record = { ...this.runRecord("failed", failure.startedAt, failure.headSha), report: failure.report };
    const detail = `The Gate failed for PR #${String(failure.pullRequestNumber)} at ${failure.headSha}, so the Issue is back in Ready:\n\n${failure.report}`;
    await this.ports.tracker.comment(issue.id, RunComment.format(record, detail));
  }

  private runRecord(result: RunResult, startedAt: string, headSha: string): RunRecord {
    const runLink = this.environment.runLink;
    const record: RunRecord = { step: "gate", result, startedAt, endedAt: this.environment.now().toISOString(), headSha };
    if (runLink === undefined) return record;
    return { ...record, runLink };
  }

  private async readChecks(headSha: string): Promise<CheckSummary> {
    const ciWorkflow = this.environment.ciWorkflow;
    if (ciWorkflow === undefined) return GateStep.NO_CI_CHECKS;
    return this.ports.codeHost.readChecks(headSha, ciWorkflow);
  }

  private static ignored(reason: GateIgnoredReason): GateStartOutcome {
    return { kind: "ignored", reason };
  }

  private async issueOf(identifier: string, pullRequest: PullRequest): Promise<Issue> {
    const issue = await this.ports.tracker.findIssue(identifier);
    if (issue === undefined) throw new Error(`No Issue ${identifier} in the Tracker for PR #${String(pullRequest.number)} on ${pullRequest.branch}.`);
    return issue;
  }
}
