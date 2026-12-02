import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ProjectConfigLoader } from "../../src/config/project-config.ts";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import { InitStep } from "../../src/steps/init-step.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";

const INIT_OPTIONS = { teamKey: "KUD", repository: "mohasarc/kudospage" };
const OWNER = "mohasarc";

class InitScenarios {
  static async create() {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-init-"));
    const tracker = new FakeTracker([]);
    tracker.missingStatuses = ["Idea", "Building"];
    tracker.missingLabels = ["self-healing"];
    return { projectDirectory, tracker, step: new InitStep(tracker, projectDirectory) };
  }

  static async fillOwners(projectDirectory: string): Promise<void> {
    const configPath = path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH);
    const config = JSON.parse(await readFile(configPath, "utf8")) as Record<string, unknown>;
    await writeFile(configPath, JSON.stringify({ ...config, owners: [OWNER] }));
  }
}

describe("InitStep.run", () => {
  it("writes the Project Config template for the team and repository, valid once its Owners are filled in", async () => {
    const { projectDirectory, step } = await InitScenarios.create();

    const outcome = await step.run(INIT_OPTIONS);

    assert.equal(outcome.configWritten, true);
    await assert.rejects(ProjectConfigLoader.load(projectDirectory), /owners/);
    await InitScenarios.fillOwners(projectDirectory);
    const loaded = await ProjectConfigLoader.load(projectDirectory);
    assert.deepEqual(loaded.config, {
      tracker: { provider: "linear", teamKey: "KUD" },
      codeHost: { provider: "github", repository: "mohasarc/kudospage" },
      harness: { provider: "claude-code" },
      checkCommands: [],
      owners: [OWNER],
      caps: DEFAULT_CAPS,
      priorities: [],
    });
  });

  it("writes an empty Project guidance file", async () => {
    const { projectDirectory, step } = await InitScenarios.create();

    await step.run(INIT_OPTIONS);

    assert.equal(await readFile(path.join(projectDirectory, ProjectConfigLoader.GUIDANCE_PATH), "utf8"), "");
  });

  it("creates the Statuses and Factory labels the Tracker lacks", async () => {
    const { step } = await InitScenarios.create();

    const outcome = await step.run(INIT_OPTIONS);

    assert.deepEqual(outcome.createdStatuses, ["Idea", "Building"]);
    assert.deepEqual(outcome.createdLabels, ["self-healing"]);
  });

  it("keeps an existing Project Config and guidance, and still creates the Statuses and labels the Tracker lacks", async () => {
    const { projectDirectory, step } = await InitScenarios.create();
    const existingConfig = '{ "tracker": "the Owner\'s own" }\n';
    const existingGuidance = "Prefer small PRs.\n";
    await mkdir(path.join(projectDirectory, ".factory"));
    await writeFile(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH), existingConfig);
    await writeFile(path.join(projectDirectory, ProjectConfigLoader.GUIDANCE_PATH), existingGuidance);

    const outcome = await step.run(INIT_OPTIONS);

    assert.equal(outcome.configWritten, false);
    assert.equal(await readFile(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH), "utf8"), existingConfig);
    assert.equal(await readFile(path.join(projectDirectory, ProjectConfigLoader.GUIDANCE_PATH), "utf8"), existingGuidance);
    assert.deepEqual(outcome.createdStatuses, ["Idea", "Building"]);
    assert.deepEqual(outcome.createdLabels, ["self-healing"]);
  });
});
