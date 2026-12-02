import { FactoryBranch } from "../domain/factory-branch.ts";
import type { Issue, IssueStatus } from "../domain/issue.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord } from "../domain/run-record.ts";
import type { PullRequest } from "../ports/code-host.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

export interface MainMovedOutcome {
  readonly updated: readonly PullRequest[];
}

export class MainMovedStep {
  private static readonly WAITING_STATUSES: readonly IssueStatus[] = ["In Review", "Ready"];

  private readonly ports: StepPorts;
  private readonly environment: StepEnvironment;

  constructor(ports: StepPorts, environment: StepEnvironment) {
    this.ports = ports;
    this.environment = environment;
  }

  async run(): Promise<MainMovedOutcome> {
    const startedAt = this.environment.now().toISOString();
    const updated: PullRequest[] = [];
    for (const pullRequest of await this.ports.codeHost.listOpenFactoryPullRequests()) {
      const issue = await this.waitingIssueOf(pullRequest);
      if (issue === undefined) continue;
      await this.ports.codeHost.updatePullRequestFromMain(pullRequest);
      await this.recordUpdate(issue, pullRequest, startedAt);
      updated.push(pullRequest);
    }
    return { updated };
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
