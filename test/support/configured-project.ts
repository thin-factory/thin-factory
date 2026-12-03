import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import path from "node:path";
import type { ProjectConfig } from "../../src/project-config/project-config.ts";
import { ProjectConfigLoader } from "../../src/project-config/project-config-loader.ts";

export class ConfiguredProject {
  static withoutConfig(): Promise<string> {
    return mkdtemp(path.join(tmpdir(), "thin-factory-project-"));
  }

  static async withConfig(configText: string): Promise<string> {
    const projectDirectory = await ConfiguredProject.withoutConfig();
    await mkdir(path.join(projectDirectory, ".thin-factory"));
    await writeFile(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH), configText);
    return projectDirectory;
  }

  static async validConfigOf(projectDirectory: string): Promise<ProjectConfig> {
    const result = await ProjectConfigLoader.load(projectDirectory);
    assert.ok(result.valid, `the config is valid: ${result.valid ? "" : result.problems.join("; ")}`);
    return result.config;
  }
}
