import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ProcessRunner } from "../process/process-runner.ts";
import type { AgentBuildReport } from "../steps/build-agent.ts";

export interface BuildHandoffOptions {
  readonly directory: string;
  readonly projectDirectory: string;
  readonly processRunner: ProcessRunner;
}

export class BuildHandoff {
  private static readonly REPORT_FILE = "report.json";
  private static readonly BUNDLE_FILE = "branch.bundle";
  private static readonly SUCCESS_EXIT_CODE = 0;
  private static readonly MISSING_FILE_CODE = "ENOENT";

  private static readonly REPORT_SCHEMA: z.ZodType<AgentBuildReport> = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("pull-request"), branch: z.string().min(1), title: z.string().min(1), decisionBrief: z.string() }),
    z.object({ kind: z.literal("too-large"), suggestedSplit: z.string().min(1) }),
    z.object({ kind: z.literal("failed"), report: z.string().min(1) }),
  ]);

  readonly reportPath: string;
  readonly bundlePath: string;
  private readonly directory: string;
  private readonly projectDirectory: string;
  private readonly processRunner: ProcessRunner;

  constructor(options: BuildHandoffOptions) {
    this.directory = options.directory;
    this.reportPath = path.join(options.directory, BuildHandoff.REPORT_FILE);
    this.bundlePath = path.join(options.directory, BuildHandoff.BUNDLE_FILE);
    this.projectDirectory = options.projectDirectory;
    this.processRunner = options.processRunner;
  }

  async write(report: AgentBuildReport): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    if (report.kind === "pull-request") await this.bundle(report.branch);
    await writeFile(this.reportPath, JSON.stringify(report));
  }

  async readReport(): Promise<AgentBuildReport> {
    const reportText = await BuildHandoff.unlessMissing(() => readFile(this.reportPath, "utf8"));
    if (reportText === undefined) return BuildHandoff.failed("The agent job handed off no report.");
    const json = BuildHandoff.parseJson(reportText);
    if (json === undefined) return BuildHandoff.failed("The handed-off report is not valid JSON.");
    const validation = BuildHandoff.REPORT_SCHEMA.safeParse(json);
    if (!validation.success) return BuildHandoff.failed(`The handed-off report does not match the schema:\n${z.prettifyError(validation.error)}`);
    if (validation.data.kind !== "pull-request") return validation.data;
    const bundleProblem = await this.bundleProblem();
    if (bundleProblem !== undefined) return BuildHandoff.failed(bundleProblem);
    return validation.data;
  }

  private async bundleProblem(): Promise<string | undefined> {
    const bundleStats = await BuildHandoff.unlessMissing(() => lstat(this.bundlePath));
    if (bundleStats === undefined) return `The agent job handed off no branch bundle at ${this.bundlePath}.`;
    if (!bundleStats.isFile()) return `The branch bundle ${this.bundlePath} is not a regular file.`;
    return undefined;
  }

  private static failed(report: string): AgentBuildReport {
    return { kind: "failed", report };
  }

  private static parseJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  private static async unlessMissing<T>(read: () => Promise<T>): Promise<T | undefined> {
    try {
      return await read();
    } catch (error) {
      if (BuildHandoff.isMissingFile(error)) return undefined;
      throw error;
    }
  }

  private static isMissingFile(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === BuildHandoff.MISSING_FILE_CODE;
  }

  private async bundle(branch: string): Promise<void> {
    const outcome = await this.processRunner.run({
      command: "git",
      args: ["bundle", "create", "--quiet", this.bundlePath, `refs/heads/${branch}`],
      workingDirectory: this.projectDirectory,
    });
    if (outcome.exitCode !== BuildHandoff.SUCCESS_EXIT_CODE) throw new Error(`Bundling ${branch} failed:\n${outcome.stderr}`);
  }
}
