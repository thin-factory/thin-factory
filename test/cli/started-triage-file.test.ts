import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { StartedTriageFile } from "../../src/cli/started-triage-file.ts";
import type { StartedTriage } from "../../src/steps/triage-step.ts";

const STARTED_TRIAGE: StartedTriage = { issueIds: ["issue-1", "issue-2"], startedAt: "2026-12-02T06:00:00.000Z" };

class StartedTriagePaths {
  static async create(): Promise<string> {
    return path.join(await mkdtemp(path.join(tmpdir(), "factory-started-triage-")), "started-triage.json");
  }
}

describe("StartedTriageFile", () => {
  it("reads back the started Triage it wrote, on a single line", async () => {
    const startedTriagePath = await StartedTriagePaths.create();

    await StartedTriageFile.write(startedTriagePath, STARTED_TRIAGE);

    assert.deepEqual(await StartedTriageFile.read(startedTriagePath), STARTED_TRIAGE);
    assert.equal((await readFile(startedTriagePath, "utf8")).trim().split("\n").length, 1);
  });

  it("rejects a started Triage that does not match the schema, naming the file", async () => {
    const startedTriagePath = await StartedTriagePaths.create();
    await writeFile(startedTriagePath, JSON.stringify({ ...STARTED_TRIAGE, issueIds: [""] }));

    await assert.rejects(StartedTriageFile.read(startedTriagePath), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(startedTriagePath));
      assert.match(error.message, /issueIds/);
      return true;
    });
  });
});
