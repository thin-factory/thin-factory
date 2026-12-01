import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ProjectConfigLoader } from "../../src/config/project-config.ts";

const VALID_CONFIG = {
  tracker: { provider: "linear", teamKey: "KUD" },
  codeHost: { provider: "github", repository: "mohasarc/kudospage" },
  harness: { provider: "claude-code" },
  checkCommands: ["pnpm typecheck", "pnpm test"],
};

class ProjectDirectories {
  static async withConfig(config: unknown): Promise<string> {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-project-config-"));
    await mkdir(path.join(projectDirectory, ".factory"));
    await writeFile(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH), JSON.stringify(config));
    return projectDirectory;
  }
}

describe("ProjectConfigLoader.load", () => {
  it("loads a valid Project Config", async () => {
    const projectDirectory = await ProjectDirectories.withConfig(VALID_CONFIG);

    const loaded = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(loaded, { config: VALID_CONFIG });
  });

  it("names the path when the Project has no config file", async () => {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-project-config-"));

    await assert.rejects(ProjectConfigLoader.load(projectDirectory), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH)));
      assert.match(error.message, /No Project Config/);
      return true;
    });
  });

  it("names the path and the offending field when the config breaks the schema", async () => {
    const invalidConfig = { ...VALID_CONFIG, codeHost: { provider: "github", repository: "kudospage" } };
    const projectDirectory = await ProjectDirectories.withConfig(invalidConfig);

    await assert.rejects(ProjectConfigLoader.load(projectDirectory), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /^Invalid Project Config at /);
      assert.ok(error.message.includes(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH)));
      assert.match(error.message, /codeHost\.repository/);
      return true;
    });
  });

  it("loads .factory/guidance.md verbatim when present", async () => {
    const projectDirectory = await ProjectDirectories.withConfig(VALID_CONFIG);
    const guidance = "# Guidance\n\n  Keep pages under 50 KB.\n\n";
    await writeFile(path.join(projectDirectory, ProjectConfigLoader.GUIDANCE_PATH), guidance);

    const loaded = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(loaded, { config: VALID_CONFIG, guidance });
  });
});
