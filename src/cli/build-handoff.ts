import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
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

  private async bundle(branch: string): Promise<void> {
    const outcome = await this.processRunner.run({
      command: "git",
      args: ["bundle", "create", "--quiet", this.bundlePath, `refs/heads/${branch}`],
      workingDirectory: this.projectDirectory,
    });
    if (outcome.exitCode !== BuildHandoff.SUCCESS_EXIT_CODE) throw new Error(`Bundling ${branch} failed:\n${outcome.stderr}`);
  }
}
