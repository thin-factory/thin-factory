import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { Harness } from "../ports/harness.ts";
import { BuildResultParser, type BuildResult } from "./build-result.ts";
import type { StartedBuild } from "./build-step.ts";
import { InstructionLibrary } from "./instruction-library.ts";

export interface BuildAgentEnvironment {
  readonly projectDirectory: string;
  readonly checkCommands: readonly string[];
  readonly guidance?: string;
}

export type AgentBuildReport =
  | { readonly kind: "pull-request"; readonly branch: string; readonly title: string; readonly decisionBrief: string }
  | { readonly kind: "too-large"; readonly suggestedSplit: string }
  | { readonly kind: "failed"; readonly report: string };

export class BuildAgent {
  private static readonly PARENT_DIRECTORY = "..";
  private static readonly NO_CHECK_COMMANDS = "None.";
  private readonly harness: Harness;
  private readonly environment: BuildAgentEnvironment;

  constructor(harness: Harness, environment: BuildAgentEnvironment) {
    this.harness = harness;
    this.environment = environment;
  }

  async run(startedBuild: StartedBuild): Promise<AgentBuildReport> {
    const buildResult = await this.runHarness(startedBuild);
    if (buildResult.kind !== "pull-request") return buildResult;
    try {
      const decisionBrief = await this.readDecisionBrief(buildResult.briefPath);
      return { kind: "pull-request", branch: buildResult.branch, title: buildResult.title, decisionBrief };
    } catch (error) {
      return { kind: "failed", report: `The Decision Brief could not be read: ${BuildAgent.messageOf(error)}` };
    }
  }

  private async runHarness(startedBuild: StartedBuild): Promise<BuildResult> {
    const request = { prompt: await this.buildPrompt(startedBuild), workingDirectory: this.environment.projectDirectory };
    try {
      return BuildResultParser.parse(await this.harness.run(request));
    } catch (error) {
      return { kind: "failed", report: `The Harness threw: ${BuildAgent.messageOf(error)}` };
    }
  }

  private static messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }

  private async readDecisionBrief(briefPath: string): Promise<string> {
    const projectRealPath = await realpath(this.environment.projectDirectory);
    const briefRealPath = await realpath(path.resolve(projectRealPath, briefPath));
    const relativeBriefPath = path.relative(projectRealPath, briefRealPath);
    const leavesProject = relativeBriefPath.split(path.sep)[0] === BuildAgent.PARENT_DIRECTORY;
    const isOutsideProject = leavesProject || path.isAbsolute(relativeBriefPath);
    if (isOutsideProject) throw new Error(`The Decision Brief ${briefPath} is outside the project directory`);
    const briefStats = await stat(briefRealPath);
    if (!briefStats.isFile()) throw new Error(`The Decision Brief ${briefPath} is not a regular file`);
    return readFile(briefRealPath, "utf8");
  }

  private async buildPrompt(startedBuild: StartedBuild): Promise<string> {
    const { issue, branch } = startedBuild;
    const instruction = await InstructionLibrary.read("build");
    return [
      instruction,
      "## Issue",
      `Identifier: ${issue.identifier}`,
      `Title: ${issue.title}`,
      "Description:",
      issue.description,
      ...BuildAgent.issueCommentsSection(startedBuild),
      "## Branch",
      branch,
      ...BuildAgent.fixBuildSections(startedBuild),
      "## Check commands",
      this.checkCommandList(),
      ...this.guidanceSection(),
    ].join("\n\n");
  }

  private static issueCommentsSection(startedBuild: StartedBuild): string[] {
    const { issueComments } = startedBuild;
    if (issueComments.length === 0) return [];
    const comments = issueComments.map((comment) => `Comment at ${comment.createdAt}:\n\n${comment.body}`);
    return ["## Issue comments", ...comments];
  }

  private static fixBuildSections(startedBuild: StartedBuild): string[] {
    if (startedBuild.from !== "gate") return [];
    const { pullRequest, branch, gateReport } = startedBuild;
    const pullRequestName = `PR #${String(pullRequest.number)} (${pullRequest.url})`;
    const fixBuild = `The Gate failed ${pullRequestName}. Continue its existing branch origin/${branch} and address the Gate report, as "Fixing a PR" above says.`;
    return ["## Fix Build", fixBuild, "## Gate report", gateReport];
  }

  private guidanceSection(): string[] {
    const guidance = this.environment.guidance;
    if (guidance === undefined) return [];
    return ["## Project guidance", guidance];
  }

  private checkCommandList(): string {
    const checkCommands = this.environment.checkCommands;
    if (checkCommands.length === 0) return BuildAgent.NO_CHECK_COMMANDS;
    return checkCommands.map((checkCommand) => `- \`${checkCommand}\``).join("\n");
  }
}
