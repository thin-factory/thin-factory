import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ProjectConfigLoader } from "../../src/project-config/project-config-loader.ts";

export class ConfiguredProject {
  static withoutConfig(): Promise<string> {
    return mkdtemp(path.join(tmpdir(), "factory-project-"));
  }

  static async withConfig(configText: string): Promise<string> {
    const projectDirectory = await ConfiguredProject.withoutConfig();
    await mkdir(path.join(projectDirectory, ".factory"));
    await writeFile(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH), configText);
    return projectDirectory;
  }
}
