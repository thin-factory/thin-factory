import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import type { LinearTrackerConfig } from "../../../src/project-config/project-config.ts";
import { LinearTracker } from "../../../src/tracker/linear/linear-tracker.ts";
import { ConfiguredProject } from "../../support/configured-project.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

const TRACKER_CONFIG = "tracker:\n  provider: linear\n  team: KUD\n";

const TRACKER_CONFIG_WITHOUT_TEAM = "tracker:\n  provider: linear\n";

class LinearTrackerConfigs {
  static async of(configText: string): Promise<LinearTrackerConfig> {
    const { tracker } = await ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig(configText));
    assert.equal(tracker?.provider, "linear", "the config has a Linear tracker");
    return tracker;
  }
}

describe("LinearTracker.of", () => {
  it("builds the tracker when LINEAR_API_KEY and tracker.team are set", async () => {
    const result = LinearTracker.of(await LinearTrackerConfigs.of(TRACKER_CONFIG), { LINEAR_API_KEY: "lin_api_key" }, THIN_FACTORY_DIRECTORY);

    assert.equal(result.configured, true);
  });

  it("names LINEAR_API_KEY and tracker.team when neither is set", async () => {
    const result = LinearTracker.of(await LinearTrackerConfigs.of(TRACKER_CONFIG_WITHOUT_TEAM), {}, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["LINEAR_API_KEY", "tracker.team"] });
  });

  it("names tracker.team when the Linear tracker leaves it out", async () => {
    const result = LinearTracker.of(await LinearTrackerConfigs.of(TRACKER_CONFIG_WITHOUT_TEAM), { LINEAR_API_KEY: "lin_api_key" }, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["tracker.team"] });
  });

  it("names an empty LINEAR_API_KEY as missing", async () => {
    const result = LinearTracker.of(await LinearTrackerConfigs.of(TRACKER_CONFIG), { LINEAR_API_KEY: "" }, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["LINEAR_API_KEY"] });
  });
});
