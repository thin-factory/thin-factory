import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { Issue } from "../domain/issue.ts";
import { NextIssueSelector } from "../domain/next-issue-selector.ts";
import { RunComment } from "../domain/run-comment.ts";
import type { RunRecord } from "../domain/run-record.ts";
import type { CodeHost, PullRequestReference } from "../ports/code-host.ts";
import type { Harness } from "../ports/harness.ts";
import type { Tracker } from "../ports/tracker.ts";
import { BuildResultParser, type BuildResult } from "./build-result.ts";
import { InstructionLibrary } from "./instruction-library.ts";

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

export type BuildStepOutcome =
  | { readonly kind: "idle"; readonly reason: "no-ready-issue" }
  | { readonly kind: "built"; readonly issue: Issue; readonly pullRequest: PullRequestReference };

type PullRequestBuildResult = Extract<BuildResult, { kind: "pull-request" }>;

export class BuildStep {
  private static readonly BRANCH_PREFIX = "factory/";
  private static readonly PARENT_DIRECTORY = "..";
  private static readonly NO_CHECK_COMMANDS = "None.";
  private readonly ports: BuildStepPorts;
  private readonly environment: StepEnvironment;

  constructor(ports: BuildStepPorts, environment: StepEnvironment) {
    this.ports = ports;
    this.environment = environment;
  }

  async run(): Promise<BuildStepOutcome> {
    const startedAt = this.environment.now();
    const issue = NextIssueSelector.select(await this.ports.tracker.listIssues("Ready"));
    if (issue === undefined) return { kind: "idle", reason: "no-ready-issue" };
    await this.ports.tracker.setStatus(issue.id, "Building");
    const buildResult = await this.runHarness(issue);
    if (buildResult.kind === "failed") throw new Error(`The Build of ${issue.identifier} failed: ${buildResult.report}`);
    const pullRequest = await this.openPullRequest(issue, buildResult);
    await this.ports.tracker.linkPullRequest(issue.id, pullRequest);
    await this.ports.tracker.setStatus(issue.id, "In Review");
    await this.postRunComment(issue, startedAt, pullRequest);
    return { kind: "built", issue, pullRequest };
  }

  private async runHarness(issue: Issue): Promise<BuildResult> {
    const harnessResult = await this.ports.harness.run({
      prompt: await this.buildPrompt(issue),
      workingDirectory: this.environment.projectDirectory,
    });
    return BuildResultParser.parse(harnessResult);
  }

  private async openPullRequest(issue: Issue, pullRequestResult: PullRequestBuildResult): Promise<PullRequestReference> {
    const branch = BuildStep.branchFor(issue);
    if (pullRequestResult.branch !== branch) {
      throw new Error(`The Build of ${issue.identifier} reported branch ${pullRequestResult.branch} instead of ${branch}`);
    }
    const decisionBrief = await this.readDecisionBrief(pullRequestResult.briefPath);
    return this.ports.codeHost.openPullRequest({
      branch,
      title: pullRequestResult.title,
      body: decisionBrief,
      workingDirectory: this.environment.projectDirectory,
    });
  }

  private async readDecisionBrief(briefPath: string): Promise<string> {
    const projectRealPath = await realpath(this.environment.projectDirectory);
    const briefRealPath = await realpath(path.resolve(projectRealPath, briefPath));
    const relativeBriefPath = path.relative(projectRealPath, briefRealPath);
    const leavesProject = relativeBriefPath.split(path.sep)[0] === BuildStep.PARENT_DIRECTORY;
    const isOutsideProject = leavesProject || path.isAbsolute(relativeBriefPath);
    if (isOutsideProject) throw new Error(`The Decision Brief ${briefPath} is outside the project directory`);
    const briefStats = await stat(briefRealPath);
    if (!briefStats.isFile()) throw new Error(`The Decision Brief ${briefPath} is not a regular file`);
    return readFile(briefRealPath, "utf8");
  }

  private async postRunComment(issue: Issue, startedAt: Date, pullRequest: PullRequestReference): Promise<void> {
    const runLink = this.environment.runLink;
    const record: RunRecord = {
      step: "build",
      result: "succeeded",
      startedAt: startedAt.toISOString(),
      endedAt: this.environment.now().toISOString(),
      ...(runLink === undefined ? {} : { runLink }),
      from: "ready",
    };
    const detail = `Opened PR #${String(pullRequest.number)}: ${pullRequest.url}`;
    await this.ports.tracker.comment(issue.id, RunComment.format(record, detail));
  }

  private async buildPrompt(issue: Issue): Promise<string> {
    const instruction = await InstructionLibrary.read("build");
    return [
      instruction,
      "## Issue",
      `Identifier: ${issue.identifier}`,
      `Title: ${issue.title}`,
      "Description:",
      issue.description,
      "## Branch",
      BuildStep.branchFor(issue),
      "## Check commands",
      this.checkCommandList(),
      ...this.guidanceSection(),
    ].join("\n\n");
  }

  private guidanceSection(): string[] {
    const guidance = this.environment.guidance;
    if (guidance === undefined) return [];
    return ["## Project guidance", guidance];
  }

  private checkCommandList(): string {
    const checkCommands = this.environment.checkCommands;
    if (checkCommands.length === 0) return BuildStep.NO_CHECK_COMMANDS;
    return checkCommands.map((checkCommand) => `- \`${checkCommand}\``).join("\n");
  }

  private static branchFor(issue: Issue): string {
    return `${BuildStep.BRANCH_PREFIX}${issue.identifier}`;
  }
}
