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

  it("runs the fix Step on the build Step's Harness when the config names one, else on the default", () => {
    const buildHarnessConfig = new HarnessConfig({ harness: "claude-code" }, { build: { harness: "codex", model: "gpt-5-codex" } });

    assert.deepEqual(buildHarnessConfig.harnessFor("fix"), { harness: "codex", model: "gpt-5-codex" });
    assert.deepEqual(harnessConfig.harnessFor("fix"), { harness: "claude-code" });
  });
});
