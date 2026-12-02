import { FactoryBranch } from "../domain/factory-branch.ts";
import type { Issue } from "../domain/issue.ts";
import type { PullRequest } from "../ports/code-host.ts";
import type { StepEnvironment, StepPorts } from "./step.ts";

export interface StartedGate {
  readonly issue: Issue;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly pullRequestBody: string;
  readonly startedAt: string;
}

export type GateStartOutcome = { readonly kind: "started"; readonly startedGate: StartedGate };

export class GateStep {
  private readonly ports: StepPorts;
  private readonly environment: StepEnvironment;

  constructor(ports: StepPorts, environment: StepEnvironment) {
    this.ports = ports;
    this.environment = environment;
  }

  async start(pullRequestNumber: number): Promise<GateStartOutcome> {
    const startedAt = this.environment.now().toISOString();
    const pullRequest = await this.ports.codeHost.readPullRequest(pullRequestNumber);
    const issue = await this.issueOf(pullRequest);
    const startedGate = { issue, pullRequestNumber, headSha: pullRequest.headSha, pullRequestBody: pullRequest.body, startedAt };
    return { kind: "started", startedGate };
  }

  private async issueOf(pullRequest: PullRequest): Promise<Issue> {
    const identifier = FactoryBranch.issueIdentifier(pullRequest.branch);
    if (identifier === undefined) throw new Error(`PR #${String(pullRequest.number)} on ${pullRequest.branch} is not on a Factory branch.`);
    const issue = await this.ports.tracker.findIssue(identifier);
    if (issue === undefined) throw new Error(`No Issue ${identifier} in the Tracker for PR #${String(pullRequest.number)} on ${pullRequest.branch}.`);
    return issue;
  }
}
