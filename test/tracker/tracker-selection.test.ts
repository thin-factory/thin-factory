import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import type { ProjectConfig } from "../../src/project-config/project-config.ts";
import { TrackerSelection } from "../../src/tracker/tracker-selection.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

class ProjectConfigs {
  static async of(configText: string): Promise<ProjectConfig> {
    return ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig(configText));
  }
}

describe("TrackerSelection.of", () => {
  it("names tracker when the config has no tracker", async () => {
    const result = TrackerSelection.of(await ProjectConfigs.of(""), { LINEAR_API_KEY: "lin_api_key" }, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["tracker"] });
  });

  it("builds the Linear tracker for a Linear tracker with its key", async () => {
    const result = TrackerSelection.of(await ProjectConfigs.of("tracker: { provider: linear, team: KUD }\n"), { LINEAR_API_KEY: "lin_api_key" }, THIN_FACTORY_DIRECTORY);

    assert.equal(result.configured, true);
  });

  it("names what the Linear tracker misses", async () => {
    const result = TrackerSelection.of(await ProjectConfigs.of("tracker: { provider: linear }\n"), {}, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["LINEAR_API_KEY", "tracker.team"] });
  });
});
