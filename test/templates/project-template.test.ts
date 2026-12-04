import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { ConfiguredProject } from "../support/configured-project.ts";

const PROJECT_TEMPLATE_DIRECTORY = fileURLToPath(new URL("../../templates/project", import.meta.url));

describe("templates/project/.thin-factory/config.yml", () => {
  it("is a valid config that spells out the core defaults", async () => {
    const templateConfig = await ConfiguredProject.validConfigOf(PROJECT_TEMPLATE_DIRECTORY);
    const defaultConfig = await ConfiguredProject.validConfigOf(await ConfiguredProject.withoutConfig());

    assert.equal(templateConfig.tracker?.provider, "linear");
    assert.deepEqual(templateConfig.caps, defaultConfig.caps);
    assert.equal(templateConfig.buildStrategy, defaultConfig.buildStrategy);
    assert.deepEqual(templateConfig.schedules, defaultConfig.schedules);
    assert.deepEqual(templateConfig.harness, defaultConfig.harness);
    assert.equal(templateConfig.statusLines, defaultConfig.statusLines);
    assert.equal(templateConfig.agentTimeoutMinutes, defaultConfig.agentTimeoutMinutes);
    assert.deepEqual(templateConfig.routeTable.routes, defaultConfig.routeTable.routes);
  });
});
