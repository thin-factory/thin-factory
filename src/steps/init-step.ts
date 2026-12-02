import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ProjectConfigLoader } from "../config/project-config.ts";
import type { FactoryLabel } from "../domain/factory-label.ts";
import type { IssueStatus } from "../domain/issue.ts";
import type { Tracker } from "../ports/tracker.ts";

export interface InitOptions {
  readonly teamKey: string;
  readonly repository: string;
}

export interface InitOutcome {
  readonly configWritten: boolean;
  readonly createdStatuses: readonly IssueStatus[];
  readonly createdLabels: readonly FactoryLabel[];
}

export class InitStep {
  private static readonly CONFIG_TEMPLATE = new URL("../../templates/project-config.json", import.meta.url);

  private static readonly TEAM_KEY_PLACEHOLDER = '"{{teamKey}}"';

  private static readonly REPOSITORY_PLACEHOLDER = '"{{repository}}"';

  private static readonly CREATE_ONLY_FLAG = "wx";

  private static readonly FILE_EXISTS_CODE = "EEXIST";

  private readonly tracker: Tracker;
  private readonly projectDirectory: string;

  constructor(tracker: Tracker, projectDirectory: string) {
    this.tracker = tracker;
    this.projectDirectory = projectDirectory;
  }

  async run(options: InitOptions): Promise<InitOutcome> {
    const configWritten = await this.writeConfig(options);
    await InitStep.writeUnlessPresent(path.join(this.projectDirectory, ProjectConfigLoader.GUIDANCE_PATH), "");
    const statuses = await this.tracker.ensureStatuses();
    const labels = await this.tracker.ensureLabels();
    return { configWritten, createdStatuses: statuses.created, createdLabels: labels.created };
  }

  private async writeConfig(options: InitOptions): Promise<boolean> {
    const configPath = path.join(this.projectDirectory, ProjectConfigLoader.CONFIG_PATH);
    await mkdir(path.dirname(configPath), { recursive: true });
    return InitStep.writeUnlessPresent(configPath, await InitStep.configText(options));
  }

  private static async writeUnlessPresent(filePath: string, text: string): Promise<boolean> {
    try {
      await writeFile(filePath, text, { flag: InitStep.CREATE_ONLY_FLAG });
      return true;
    } catch (error) {
      const isPresent = error instanceof Error && "code" in error && error.code === InitStep.FILE_EXISTS_CODE;
      if (isPresent) return false;
      throw error;
    }
  }

  private static async configText(options: InitOptions): Promise<string> {
    const template = await readFile(InitStep.CONFIG_TEMPLATE, "utf8");
    return template
      .replace(InitStep.TEAM_KEY_PLACEHOLDER, () => JSON.stringify(options.teamKey))
      .replace(InitStep.REPOSITORY_PLACEHOLDER, () => JSON.stringify(options.repository));
  }
}
