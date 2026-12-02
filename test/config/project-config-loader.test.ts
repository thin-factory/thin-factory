import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ProjectConfigLoader } from "../../src/config/project-config.ts";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";

const VALID_CONFIG = {
  tracker: { provider: "linear", teamKey: "KUD" },
  codeHost: { provider: "github", repository: "mohasarc/kudospage" },
  harness: { provider: "claude-code" },
  checkCommands: ["pnpm typecheck", "pnpm test"],
  owners: ["mohasarc"],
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

    assert.deepEqual(loaded, { config: { ...VALID_CONFIG, caps: DEFAULT_CAPS, priorities: [] } });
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

    assert.deepEqual(loaded, { config: { ...VALID_CONFIG, caps: DEFAULT_CAPS, priorities: [] }, guidance });
  });

  it("merges partial caps with the defaults", async () => {
    const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, caps: { maxInReview: 5 } });

    const loaded = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(loaded.config.caps, { maxBuilding: 1, maxInReview: 5, maxBuildsPerDay: 3 });
  });

  for (const invalidCap of [0, -1, 1.5]) {
    it(`rejects a cap of ${String(invalidCap)}, naming the field`, async () => {
      const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, caps: { maxBuildsPerDay: invalidCap } });

      await assert.rejects(ProjectConfigLoader.load(projectDirectory), /caps\.maxBuildsPerDay/);
    });
  }

  it("rejects an unknown cap", async () => {
    const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, caps: { maxParallel: 2 } });

    await assert.rejects(ProjectConfigLoader.load(projectDirectory), /maxParallel/);
  });

  it("loads the Project's priorities in order when present", async () => {
    const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, priorities: ["Visitors first", "No new dependencies"] });

    const loaded = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(loaded.config.priorities, ["Visitors first", "No new dependencies"]);
  });

  it("rejects priorities that are not a list of text, naming the field", async () => {
    const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, priorities: "Visitors first" });

    await assert.rejects(ProjectConfigLoader.load(projectDirectory), /priorities/);
  });

  it("loads the name of the Project's CI workflow when present", async () => {
    const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, ciWorkflow: "CI" });

    const loaded = await ProjectConfigLoader.load(projectDirectory);

    assert.equal(loaded.config.ciWorkflow, "CI");
  });

  it("rejects an empty CI workflow name", async () => {
    const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, ciWorkflow: "" });

    await assert.rejects(ProjectConfigLoader.load(projectDirectory), /ciWorkflow/);
  });

  it("rejects a config without owners, naming the field", async () => {
    const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, owners: undefined });

    await assert.rejects(ProjectConfigLoader.load(projectDirectory), /owners/);
  });

  for (const invalidOwners of [[], [""]]) {
    it(`rejects owners of ${JSON.stringify(invalidOwners)}, naming the field`, async () => {
      const projectDirectory = await ProjectDirectories.withConfig({ ...VALID_CONFIG, owners: invalidOwners });

      await assert.rejects(ProjectConfigLoader.load(projectDirectory), /owners/);
    });
  }
});
