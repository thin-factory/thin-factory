import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { KitPrompt, type KitPromptSources } from "../../src/agent-run/kit-prompt.ts";

class KitFixture {
  static async directoryWith(relativeFilePaths: readonly string[]): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), "factory-kit-prompt-"));
    for (const relativeFilePath of relativeFilePaths) {
      const filePath = path.join(directory, relativeFilePath);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, `# ${relativeFilePath}\n`);
    }
    return directory;
  }

  static async triageSources(): Promise<KitPromptSources> {
    return {
      factoryDirectory: await KitFixture.directoryWith(["kits/shared/step-agent.md", "kits/triage/triage.md", "providers/linear/usage.md"]),
      projectDirectory: await KitFixture.directoryWith([]),
      trackerProvider: "linear",
    };
  }
}

describe("KitPrompt.compose run facts", () => {
  it("states each field of the Factory Event", async () => {
    const prompt = await KitPrompt.compose("triage", await KitFixture.triageSources(), {
      event: { kind: "schedule", schedule: "triage" },
      statusLines: true,
    });

    assert.match(prompt, /^Factory Event:\n- kind: schedule\n- schedule: triage$/m);
  });

  it("says Status Lines are on when the Project keeps them", async () => {
    const prompt = await KitPrompt.compose("triage", await KitFixture.triageSources(), {
      event: { kind: "schedule", schedule: "triage" },
      statusLines: true,
    });

    assert.match(prompt, /^Status Lines: on$/m);
  });

  it("says Status Lines are off when the Project switched them off", async () => {
    const prompt = await KitPrompt.compose("triage", await KitFixture.triageSources(), {
      event: { kind: "schedule", schedule: "triage" },
      statusLines: false,
    });

    assert.match(prompt, /^Status Lines: off$/m);
  });
});
