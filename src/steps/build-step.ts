import type { Issue } from "../domain/issue.ts";
import { NextIssueSelector } from "../domain/next-issue-selector.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord } from "../domain/run-record.ts";
import type { CodeHost, PullRequestReference } from "../ports/code-host.ts";
import type { Harness } from "../ports/harness.ts";
import type { Tracker } from "../ports/tracker.ts";
import { BuildAgent, type AgentBuildReport } from "./build-agent.ts";

export interface StepEnvironment {
  readonly projectDirectory: string;
  readonly runLink?: string;
  readonly now: () => Date;
  readonly checkCommands: readonly string[];
  readonly guidance?: string;
}

export interface BuildStepPorts {
  readonly tracker: Tracker;
  readonly codeHost: CodeHost;
  readonly harness: Harness;
}

export interface StartedBuild {
  readonly issue: Issue;
  readonly branch: string;
  readonly startedAt: string;
}

type IdleOutcome = { readonly kind: "idle"; readonly reason: "no-ready-issue" };

export type BuildStartOutcome = IdleOutcome | { readonly kind: "started"; readonly startedBuild: StartedBuild };

export type BuildStepOutcome = IdleOutcome | { readonly kind: "built"; readonly issue: Issue; readonly pullRequest: PullRequestReference };

type PullRequestReport = Extract<AgentBuildReport, { kind: "pull-request" }>;

export class BuildStep {
  private static readonly BRANCH_PREFIX = "factory/";
  private readonly ports: BuildStepPorts;
  private readonly environment: StepEnvironment;
  private readonly agent: BuildAgent;

  constructor(ports: BuildStepPorts, environment: StepEnvironment) {
    this.ports = ports;
    this.environment = environment;
    this.agent = new BuildAgent(ports.harness, environment);
  }

  async start(): Promise<BuildStartOutcome> {
    const startedAt = this.environment.now();
    const issue = NextIssueSelector.select(await this.ports.tracker.listIssues("Ready"));
    if (issue === undefined) return { kind: "idle", reason: "no-ready-issue" };
    await this.ports.tracker.setStatus(issue.id, "Building");
    return { kind: "started", startedBuild: { issue, branch: BuildStep.branchFor(issue), startedAt: startedAt.toISOString() } };
  }

  async run(): Promise<BuildStepOutcome> {
    const startOutcome = await this.start();
    if (startOutcome.kind === "idle") return startOutcome;
    const { issue, branch, startedAt } = startOutcome.startedBuild;
    const agentReport = await this.agent.run(issue, branch);
    if (agentReport.kind === "failed") throw new Error(`The Build of ${issue.identifier} failed: ${agentReport.report}`);
    const pullRequest = await this.openPullRequest(issue, agentReport);
    await this.ports.tracker.linkPullRequest(issue.id, pullRequest);
    await this.ports.tracker.setStatus(issue.id, "In Review");
    await this.postRunComment(issue, startedAt, pullRequest);
    return { kind: "built", issue, pullRequest };
  }

  private async openPullRequest(issue: Issue, pullRequestReport: PullRequestReport): Promise<PullRequestReference> {
    const branch = BuildStep.branchFor(issue);
    if (pullRequestReport.branch !== branch) {
      throw new Error(`The Build of ${issue.identifier} reported branch ${pullRequestReport.branch} instead of ${branch}`);
    }
    return this.ports.codeHost.openPullRequest({
      branch,
      title: pullRequestReport.title,
      body: pullRequestReport.decisionBrief,
      branchSource: this.environment.projectDirectory,
    });
  }

  private async postRunComment(issue: Issue, startedAt: string, pullRequest: PullRequestReference): Promise<void> {
    const runLink = this.environment.runLink;
    const record: RunRecord = {
      step: "build",
      result: "succeeded",
      startedAt,
      endedAt: this.environment.now().toISOString(),
      ...(runLink === undefined ? {} : { runLink }),
      from: "ready",
    };
    const detail = `Opened PR #${String(pullRequest.number)}: ${pullRequest.url}`;
    await this.ports.tracker.comment(issue.id, RunComment.format(record, detail));
  }

  private static branchFor(issue: Issue): string {
    return `${BuildStep.BRANCH_PREFIX}${issue.identifier}`;
  }
}
