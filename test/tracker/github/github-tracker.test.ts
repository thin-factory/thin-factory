import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import type { GithubTrackerConfig } from "../../../src/project-config/project-config.ts";
import { GithubTracker } from "../../../src/tracker/github/github-tracker.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

const TRACKER_CONFIG: GithubTrackerConfig = { provider: "github", project: { organization: "acme", number: 7 }, repository: "acme/app" };

describe("GithubTracker.of", () => {
  it("builds the tracker when GH_TOKEN, tracker.project and the Issues repository are set", () => {
    const result = GithubTracker.of(TRACKER_CONFIG, { GH_TOKEN: "ghs_token" }, THIN_FACTORY_DIRECTORY);

    assert.equal(result.configured, true);
  });

  it("names GH_TOKEN, tracker.project and tracker.repository when none is set", () => {
    const result = GithubTracker.of({ provider: "github", project: undefined, repository: undefined }, {}, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["GH_TOKEN", "tracker.project", "tracker.repository"] });
  });

  it("names tracker.project when the GitHub tracker leaves it out", () => {
    const result = GithubTracker.of({ ...TRACKER_CONFIG, project: undefined }, { GH_TOKEN: "ghs_token" }, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["tracker.project"] });
  });

  it("names an empty GH_TOKEN as missing", () => {
    const result = GithubTracker.of(TRACKER_CONFIG, { GH_TOKEN: "" }, THIN_FACTORY_DIRECTORY);

    assert.deepEqual(result, { configured: false, missingSettings: ["GH_TOKEN"] });
  });
});
