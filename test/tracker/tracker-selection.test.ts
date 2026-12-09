import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import type { ProjectConfig } from "../../src/project-config/project-config.ts";
import { GithubStatusCounter } from "../../src/tracker/github/github-status-counter.ts";
import { LinearStatusCounter } from "../../src/tracker/linear/linear-status-counter.ts";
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
    const result = TrackerSelection.of(await ProjectConfigs.of("tracker: { provider: linear, project: 1a2b3c4d5e6f }\n"), { LINEAR_API_KEY: "lin_api_key" }, THIN_FACTORY_DIRECTORY);

    assert.ok(result.configured, "the tracker is configured");
    assert.ok(result.tracker.statusCounter instanceof LinearStatusCounter, "the tracker is Linear's");
  });

  it("builds the GitHub tracker for a GitHub tracker with GH_TOKEN", async () => {
    const configText = "tracker: { provider: github, project: acme/7 }\ncode_host: { provider: github, repository: acme/app }\n";

    const result = TrackerSelection.of(await ProjectConfigs.of(configText), { GH_TOKEN: "ghs_token", LINEAR_API_KEY: "lin_api_key" }, THIN_FACTORY_DIRECTORY);

    assert.ok(result.configured, "the tracker is configured");
    assert.ok(result.tracker.statusCounter instanceof GithubStatusCounter, "the tracker is GitHub's");
  });

  it("names what the GitHub tracker misses", async () => {
    const result = TrackerSelection.of(await ProjectConfigs.of("tracker: { provider: github }\n"), { LINEAR_API_KEY: "lin_api_key" }, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["GH_TOKEN", "tracker.project", "tracker.repository"] });
  });

  it("names what the Linear tracker misses", async () => {
    const result = TrackerSelection.of(await ProjectConfigs.of("tracker: { provider: linear, project: 1a2b3c4d5e6f }\n"), {}, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["LINEAR_API_KEY"] });
  });
});
