import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HarnessConfig } from "../../src/project-config/project-config.ts";

describe("HarnessConfig.harnessFor", () => {
  const harnessConfig = new HarnessConfig({ harness: "claude-code" }, { triage: { harness: "claude-code", model: "claude-haiku" } });

  it("returns the Step's own Harness when the config names one", () => {
    assert.deepEqual(harnessConfig.harnessFor("triage"), { harness: "claude-code", model: "claude-haiku" });
  });

  it("returns the default Harness for a Step the config leaves out", () => {
    assert.deepEqual(harnessConfig.harnessFor("build"), { harness: "claude-code" });
  });
});
