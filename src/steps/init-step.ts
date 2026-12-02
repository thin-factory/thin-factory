import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ProjectConfigLoader } from "../config/project-config.ts";
import type { Tracker } from "../ports/tracker.ts";

export interface InitOptions {
  readonly teamKey: string;
  readonly repository: string;
}

export interface InitOutcome {
  readonly configWritten: boolean;
}

export class InitStep {
  private static readonly CONFIG_TEMPLATE = new URL("../../templates/project-config.json", import.meta.url);

  private static readonly TEAM_KEY_PLACEHOLDER = '"{{teamKey}}"';

  private static readonly REPOSITORY_PLACEHOLDER = '"{{repository}}"';

  private readonly tracker: Tracker;
  private readonly projectDirectory: string;

  constructor(tracker: Tracker, projectDirectory: string) {
    this.tracker = tracker;
    this.projectDirectory = projectDirectory;
  }

  async run(options: InitOptions): Promise<InitOutcome> {
    await this.writeConfig(options);
    await writeFile(path.join(this.projectDirectory, ProjectConfigLoader.GUIDANCE_PATH), "");
    return { configWritten: true };
  }

  private async writeConfig(options: InitOptions): Promise<void> {
    const configPath = path.join(this.projectDirectory, ProjectConfigLoader.CONFIG_PATH);
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, await InitStep.configText(options));
  }

  private static async configText(options: InitOptions): Promise<string> {
    const template = await readFile(InitStep.CONFIG_TEMPLATE, "utf8");
    return template
      .replace(InitStep.TEAM_KEY_PLACEHOLDER, () => JSON.stringify(options.teamKey))
      .replace(InitStep.REPOSITORY_PLACEHOLDER, () => JSON.stringify(options.repository));
  }
}
