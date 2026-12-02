import { BuildCapacity, type CapacityVerdict } from "../domain/build-capacity.ts";
import { FactoryBranch } from "../domain/factory-branch.ts";
import type { Issue } from "../domain/issue.ts";
import { NextIssueSelector } from "../domain/next-issue-selector.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord, RunResult } from "../domain/run-record.ts";
import type { PullRequestReference } from "../ports/code-host.ts";
import type { AgentBuildReport } from "./build-agent.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

interface StartedBuildBase {
  readonly issue: Issue;
  readonly branch: string;
  readonly startedAt: string;
}

export type StartedBuild =
  | (StartedBuildBase & { readonly from: "ready" })
  | (StartedBuildBase & { readonly from: "gate"; readonly pullRequest: PullRequestReference; readonly gateReport: string });

type CapReason = Extract<CapacityVerdict, { allowed: false }>["reason"];

export type BuildStartOutcome =
  | { readonly kind: "idle"; readonly reason: "no-ready-issue" | CapReason }
  | { readonly kind: "started"; readonly startedBuild: StartedBuild };

export type BuildFinishOutcome =
  | { readonly kind: "built"; readonly issue: Issue; readonly pullRequest: PullRequestReference }
  | { readonly kind: "returned"; readonly issue: Issue; readonly reason: "too-large" | "failed" };

type PullRequestReport = Extract<AgentBuildReport, { kind: "pull-request" }>;

export class BuildStep {
  private readonly ports: StepPorts;
  private readonly environment: StepEnvironment;

  constructor(ports: StepPorts, environment: StepEnvironment) {
    this.ports = ports;
    this.environment = environment;
  }

  async start(): Promise<BuildStartOutcome> {
    const startedAt = this.environment.now();
    const capacity = await this.checkCapacity(startedAt);
    if (!capacity.allowed) return { kind: "idle", reason: capacity.reason };
    const [readyIssues, openPullRequests] = await Promise.all([
      this.ports.tracker.listIssues("Ready"),
      this.ports.codeHost.listOpenFactoryPullRequests(),
    ]);
    const issuesWithOpenPullRequest = new Set(openPullRequests.flatMap((pullRequest) => FactoryBranch.issueIdentifier(pullRequest.branch) ?? []));
    const issue = NextIssueSelector.select(readyIssues, issuesWithOpenPullRequest);
    if (issue === undefined) return { kind: "idle", reason: "no-ready-issue" };
    await this.ports.tracker.setStatus(issue.id, "Building");
    return { kind: "started", startedBuild: { issue, branch: FactoryBranch.forIssue(issue.identifier), startedAt: startedAt.toISOString(), from: "ready" } };
  }

  async finish(startedBuild: StartedBuild, agentReport: AgentBuildReport, branchSource: string): Promise<BuildFinishOutcome> {
    const { issue, startedAt } = startedBuild;
    if (agentReport.kind === "failed") return this.returnFailed(startedBuild, agentReport.report);
    if (agentReport.kind === "too-large") return this.returnTooLarge(startedBuild, agentReport.suggestedSplit);
    if (agentReport.branch !== startedBuild.branch) {
      return this.returnFailed(startedBuild, `The Build reported branch ${agentReport.branch} instead of ${startedBuild.branch}.`);
    }
    let pullRequest: PullRequestReference;
    try {
      pullRequest = await this.openPullRequest(startedBuild, agentReport, branchSource);
    } catch (error) {
      return this.returnFailed(startedBuild, `Opening the PR failed: ${BuildStep.messageOf(error)}`);
    }
    await this.ports.tracker.linkPullRequest(issue.id, pullRequest);
    await this.ports.tracker.setStatus(issue.id, "In Review");
    await this.postRunComment(issue, startedAt, "succeeded", `Opened PR #${String(pullRequest.number)}: ${pullRequest.url}`);
    return { kind: "built", issue, pullRequest };
  }

  private async returnTooLarge(startedBuild: StartedBuild, suggestedSplit: string): Promise<BuildFinishOutcome> {
    const { issue, startedAt } = startedBuild;
    await this.ports.tracker.setStatus(issue.id, "Backlog");
    await this.postRunComment(issue, startedAt, "failed", `The Issue is too large for one PR. Suggested split:\n\n${suggestedSplit}`);
    return { kind: "returned", issue, reason: "too-large" };
  }

  private async returnFailed(startedBuild: StartedBuild, report: string): Promise<BuildFinishOutcome> {
    const { issue, startedAt } = startedBuild;
    await this.ports.tracker.setStatus(issue.id, "Backlog");
    await this.postRunComment(issue, startedAt, "failed", `The Build failed:\n\n${report}`);
    await this.ports.tracker.addLabel(issue.id, "needs-owner");
    return { kind: "returned", issue, reason: "failed" };
  }

  private async checkCapacity(now: Date): Promise<CapacityVerdict> {
    const tracker = this.ports.tracker;
    const [buildingIssues, inReviewIssues, runRecords] = await Promise.all([
      tracker.listIssues("Building"),
      tracker.listIssues("In Review"),
      tracker.listRunRecords({ since: BuildCapacity.dayStart(now) }),
    ]);
    const snapshot = { buildingCount: buildingIssues.length, inReviewCount: inReviewIssues.length, runRecords, now };
    return BuildCapacity.check(snapshot, this.environment.caps);
  }

  private async openPullRequest(startedBuild: StartedBuild, pullRequestReport: PullRequestReport, branchSource: string): Promise<PullRequestReference> {
    return this.ports.codeHost.openPullRequest({
      branch: startedBuild.branch,
      title: pullRequestReport.title,
      body: pullRequestReport.decisionBrief,
      branchSource,
    });
  }

  private async postRunComment(issue: Issue, startedAt: string, result: RunResult, detail: string): Promise<void> {
    const runLink = this.environment.runLink;
    const record: RunRecord = {
      step: "build",
      result,
      startedAt,
      endedAt: this.environment.now().toISOString(),
      ...(runLink === undefined ? {} : { runLink }),
      from: "ready",
    };
    await this.ports.tracker.comment(issue.id, RunComment.format(record, detail));
  }

  private static messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }
}
