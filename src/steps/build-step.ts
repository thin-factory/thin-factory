import { BuildCapacity, type CapacityVerdict } from "../domain/build-capacity.ts";
import type { Caps } from "../domain/caps.ts";
import type { Issue } from "../domain/issue.ts";
import { NextIssueSelector } from "../domain/next-issue-selector.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord, RunResult } from "../domain/run-record.ts";
import type { CodeHost, PullRequestReference } from "../ports/code-host.ts";
import type { Tracker } from "../ports/tracker.ts";
import type { AgentBuildReport } from "./build-agent.ts";

export interface StepEnvironment {
  readonly runLink?: string;
  readonly now: () => Date;
  readonly caps: Caps;
}

export interface BuildStepPorts {
  readonly tracker: Tracker;
  readonly codeHost: CodeHost;
}

export interface StartedBuild {
  readonly issue: Issue;
  readonly branch: string;
  readonly startedAt: string;
}

type CapReason = Extract<CapacityVerdict, { allowed: false }>["reason"];

export type BuildStartOutcome =
  | { readonly kind: "idle"; readonly reason: "no-ready-issue" | CapReason }
  | { readonly kind: "started"; readonly startedBuild: StartedBuild };

export type BuildFinishOutcome =
  | { readonly kind: "built"; readonly issue: Issue; readonly pullRequest: PullRequestReference }
  | { readonly kind: "returned"; readonly issue: Issue; readonly reason: "too-large" | "failed" };

type PullRequestReport = Extract<AgentBuildReport, { kind: "pull-request" }>;

export class BuildStep {
  private static readonly BRANCH_PREFIX = "factory/";
  private readonly ports: BuildStepPorts;
  private readonly environment: StepEnvironment;

  constructor(ports: BuildStepPorts, environment: StepEnvironment) {
    this.ports = ports;
    this.environment = environment;
  }

  async start(): Promise<BuildStartOutcome> {
    const startedAt = this.environment.now();
    const capacity = await this.checkCapacity(startedAt);
    if (!capacity.allowed) return { kind: "idle", reason: capacity.reason };
    const issue = NextIssueSelector.select(await this.ports.tracker.listIssues("Ready"));
    if (issue === undefined) return { kind: "idle", reason: "no-ready-issue" };
    await this.ports.tracker.setStatus(issue.id, "Building");
    return { kind: "started", startedBuild: { issue, branch: BuildStep.branchFor(issue), startedAt: startedAt.toISOString() } };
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

  private static branchFor(issue: Issue): string {
    return `${BuildStep.BRANCH_PREFIX}${issue.identifier}`;
  }
}
