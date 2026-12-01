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
    const reportText = await readFile(this.reportPath, "utf8");
    const validation = BuildHandoff.REPORT_SCHEMA.safeParse(JSON.parse(reportText));
    if (!validation.success) throw new Error(`Invalid Build report at ${this.reportPath}:\n${z.prettifyError(validation.error)}`);
    if (validation.data.kind === "pull-request") await this.checkBundleIsRegularFile();
    return validation.data;
  }

  private async checkBundleIsRegularFile(): Promise<void> {
    const bundleStats = await lstat(this.bundlePath);
    if (!bundleStats.isFile()) throw new Error(`The branch bundle ${this.bundlePath} is not a regular file`);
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
