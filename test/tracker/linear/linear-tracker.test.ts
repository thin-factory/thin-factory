import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import type { LinearTrackerConfig } from "../../../src/project-config/project-config.ts";
import { LinearTracker } from "../../../src/tracker/linear/linear-tracker.ts";
import { ConfiguredProject } from "../../support/configured-project.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

const TRACKER_CONFIG = "tracker:\n  provider: linear\n  project: 1a2b3c4d5e6f\n";

class LinearTrackerConfigs {
  static async of(configText: string): Promise<LinearTrackerConfig> {
    const { tracker } = await ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig(configText));
    assert.equal(tracker?.provider, "linear", "the config has a Linear tracker");
    return tracker;
  }
}

describe("LinearTracker.of", () => {
  it("builds the tracker when LINEAR_API_KEY is set", async () => {
    const result = LinearTracker.of(await LinearTrackerConfigs.of(TRACKER_CONFIG), { LINEAR_API_KEY: "lin_api_key" }, THIN_FACTORY_DIRECTORY);

    assert.equal(result.configured, true);
  });

  it("names LINEAR_API_KEY when it is not set", async () => {
    const result = LinearTracker.of(await LinearTrackerConfigs.of(TRACKER_CONFIG), {}, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["LINEAR_API_KEY"] });
  });

  it("names an empty LINEAR_API_KEY as missing", async () => {
    const result = LinearTracker.of(await LinearTrackerConfigs.of(TRACKER_CONFIG), { LINEAR_API_KEY: "" }, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["LINEAR_API_KEY"] });
  });
});
