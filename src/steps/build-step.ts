import { BuildCapacity, type CapacityVerdict } from "../domain/build-capacity.ts";
import { FactoryBranch } from "../domain/factory-branch.ts";
import type { Issue } from "../domain/issue.ts";
import { NextIssueSelector } from "../domain/next-issue-selector.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord, RunResult } from "../domain/run-record.ts";
import type { PullRequest, PullRequestReference } from "../ports/code-host.ts";
import type { IssueComment } from "../ports/tracker.ts";
import type { AgentBuildReport } from "./build-agent.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

interface StartedBuildBase {
  readonly issue: Issue;
  readonly branch: string;
  readonly startedAt: string;
  readonly issueComments: readonly IssueComment[];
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

type FreshBuild = Extract<StartedBuild, { from: "ready" }>;

type FixBuild = Extract<StartedBuild, { from: "gate" }>;

export class BuildStep {
  private static readonly GATE_REPORT_SEPARATOR = "\n\n";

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
    const openPullRequestsByIssue = BuildStep.byIssueIdentifier(openPullRequests);
    const issue = NextIssueSelector.select(readyIssues, new Set(openPullRequestsByIssue.keys()));
    if (issue === undefined) return { kind: "idle", reason: "no-ready-issue" };
    const startedBuild = await this.startedBuildOf(issue, startedAt, openPullRequestsByIssue.get(issue.identifier));
    await this.ports.tracker.setStatus(issue.id, "Building");
    return { kind: "started", startedBuild };
  }

  private async startedBuildOf(issue: Issue, startedAt: Date, openPullRequest: PullRequest | undefined): Promise<StartedBuild> {
    const issueComments = await this.humanCommentsOf(issue);
    const freshBuild = { issue, branch: FactoryBranch.forIssue(issue.identifier), startedAt: startedAt.toISOString(), issueComments, from: "ready" } as const;
    if (openPullRequest === undefined) return freshBuild;
    const pullRequest = { number: openPullRequest.number, url: openPullRequest.url };
    const gateReport = await this.openGateFailureReport(issue, pullRequest);
    return { ...freshBuild, from: "gate", pullRequest, gateReport };
  }

  private async humanCommentsOf(issue: Issue): Promise<IssueComment[]> {
    const comments = await this.ports.tracker.listComments(issue.id);
    return comments
      .filter((comment) => RunComment.parse(comment.body) === undefined)
      .toSorted((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  }

  private static byIssueIdentifier(pullRequests: readonly PullRequest[]): ReadonlyMap<string, PullRequest> {
    return new Map(
      pullRequests.flatMap((pullRequest) => {
        const identifier = FactoryBranch.issueIdentifier(pullRequest.branch);
        if (identifier === undefined) return [];
        return [[identifier, pullRequest] as const];
      }),
    );
  }

  private async openGateFailureReport(issue: Issue, pullRequest: PullRequestReference): Promise<string> {
    const runRecords = await this.ports.tracker.listRunRecords({ issueId: issue.id });
    const chronological = runRecords.toSorted((left, right) => Date.parse(left.endedAt) - Date.parse(right.endedAt));
    const latestResetIndex = chronological.findLastIndex((record) => record.result === "succeeded" && (record.step === "build" || record.step === "gate"));
    const openFailureReports = chronological.slice(latestResetIndex + 1).flatMap((record) => {
      const isGateFailure = record.step === "gate" && record.result === "failed";
      if (!isGateFailure || record.report === undefined) return [];
      return [record.report];
    });
    if (openFailureReports.length > 0) return openFailureReports.join(BuildStep.GATE_REPORT_SEPARATOR);
    return `No open Gate failure is recorded for PR #${String(pullRequest.number)}: the Gate has not failed it since it last passed, if ever. Check that the PR meets the Issue and that its description lets the Owner decide.`;
  }

  async finish(startedBuild: StartedBuild, agentReport: AgentBuildReport, branchSource: string): Promise<BuildFinishOutcome> {
    if (agentReport.kind === "failed") return this.returnFailed(startedBuild, agentReport.report);
    if (agentReport.kind === "too-large") return this.returnTooLarge(startedBuild, agentReport.suggestedSplit);
    if (agentReport.branch !== startedBuild.branch) {
      return this.returnFailed(startedBuild, `The Build reported branch ${agentReport.branch} instead of ${startedBuild.branch}.`);
    }
    if (startedBuild.from === "gate") return this.finishFix(startedBuild, agentReport, branchSource);
    return this.finishFresh(startedBuild, agentReport, branchSource);
  }

  private async finishFresh(freshBuild: FreshBuild, pullRequestReport: PullRequestReport, branchSource: string): Promise<BuildFinishOutcome> {
    const { issue } = freshBuild;
    let pullRequest: PullRequestReference;
    try {
      pullRequest = await this.openPullRequest(freshBuild, pullRequestReport, branchSource);
    } catch (error) {
      return this.returnFailed(freshBuild, `Opening the PR failed: ${BuildStep.messageOf(error)}`);
    }
    await this.ports.tracker.linkPullRequest(issue.id, pullRequest);
    await this.ports.tracker.setStatus(issue.id, "In Review");
    await this.postRunComment(freshBuild, "succeeded", `Opened PR #${String(pullRequest.number)}: ${pullRequest.url}`);
    return { kind: "built", issue, pullRequest };
  }

  private async finishFix(fixBuild: FixBuild, pullRequestReport: PullRequestReport, branchSource: string): Promise<BuildFinishOutcome> {
    const { issue, pullRequest } = fixBuild;
    const pullRequestName = `PR #${String(pullRequest.number)}`;
    try {
      await this.ports.codeHost.pushPullRequestBranch({ branch: fixBuild.branch, branchSource });
      await this.ports.codeHost.updatePullRequest(pullRequest.number, { title: pullRequestReport.title, body: pullRequestReport.decisionBrief });
    } catch (error) {
      return this.returnFailed(fixBuild, `Pushing the fix to ${pullRequestName} failed: ${BuildStep.messageOf(error)}`);
    }
    await this.ports.tracker.linkPullRequest(issue.id, pullRequest);
    await this.ports.tracker.setStatus(issue.id, "In Review");
    await this.postRunComment(fixBuild, "succeeded", `Pushed the fix to ${pullRequestName}: ${pullRequest.url}`);
    return { kind: "built", issue, pullRequest };
  }

  private async returnTooLarge(startedBuild: StartedBuild, suggestedSplit: string): Promise<BuildFinishOutcome> {
    const { issue } = startedBuild;
    await this.ports.tracker.setStatus(issue.id, "Backlog");
    await this.postRunComment(startedBuild, "failed", `The Issue is too large for one PR. Suggested split:\n\n${suggestedSplit}`);
    return { kind: "returned", issue, reason: "too-large" };
  }

  private async returnFailed(startedBuild: StartedBuild, report: string): Promise<BuildFinishOutcome> {
    const { issue } = startedBuild;
    await this.ports.tracker.setStatus(issue.id, "Backlog");
    await this.postRunComment(startedBuild, "failed", `The Build failed:\n\n${report}`);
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

  private async openPullRequest(freshBuild: FreshBuild, pullRequestReport: PullRequestReport, branchSource: string): Promise<PullRequestReference> {
    return this.ports.codeHost.openPullRequest({
      branch: freshBuild.branch,
      title: pullRequestReport.title,
      body: pullRequestReport.decisionBrief,
      branchSource,
    });
  }

  private async postRunComment(startedBuild: StartedBuild, result: RunResult, detail: string): Promise<void> {
    const runLink = this.environment.runLink;
    const record: RunRecord = {
      step: "build",
      result,
      startedAt: startedBuild.startedAt,
      endedAt: this.environment.now().toISOString(),
      ...(runLink === undefined ? {} : { runLink }),
      from: startedBuild.from,
    };
    await this.ports.tracker.comment(startedBuild.issue.id, RunComment.format(record, detail));
  }

  private static messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }
}
