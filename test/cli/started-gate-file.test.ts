import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { StartedGateFile } from "../../src/cli/started-gate-file.ts";
import type { StartedGate } from "../../src/steps/gate-step.ts";

const STARTED_GATE: StartedGate = {
  issue: {
    id: "issue-1",
    identifier: "FAC-1",
    title: "Let visitors leave kudos",
    description: "Visitors can post a kudos message on a page.",
    status: "In Review",
    priority: "high",
    rank: 1,
    held: false,
    needsOwner: false,
    blockers: [],
  },
  pullRequestNumber: 7,
  headSha: "head-sha-1",
  pullRequestBody: "## Why\n\nVisitors want to say thanks.\n\n<!-- a comment -->\n",
  startedAt: "2026-12-02T10:00:00.000Z",
};

class StartedGatePaths {
  static async create(): Promise<string> {
    return path.join(await mkdtemp(path.join(tmpdir(), "factory-started-gate-")), "started-gate.json");
  }
}

describe("StartedGateFile", () => {
  it("reads back the started Gate it wrote, on a single line", async () => {
    const startedGatePath = await StartedGatePaths.create();

    await StartedGateFile.write(startedGatePath, STARTED_GATE);

    assert.deepEqual(await StartedGateFile.read(startedGatePath), STARTED_GATE);
    assert.equal((await readFile(startedGatePath, "utf8")).trim().split("\n").length, 1);
  });

  it("rejects a started Gate that does not match the schema, naming the file", async () => {
    const startedGatePath = await StartedGatePaths.create();
    await writeFile(startedGatePath, JSON.stringify({ ...STARTED_GATE, pullRequestNumber: 0 }));

    await assert.rejects(StartedGateFile.read(startedGatePath), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(startedGatePath));
      assert.match(error.message, /pullRequestNumber/);
      return true;
    });
  });
});
