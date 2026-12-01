import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { StartedBuildFile } from "../../src/cli/started-build-file.ts";
import type { StartedBuild } from "../../src/steps/build-step.ts";

const STARTED_BUILD: StartedBuild = {
  issue: {
    id: "issue-1",
    identifier: "FAC-1",
    title: "Let visitors leave kudos",
    description: "Visitors can post a kudos message on a page.\n\nKeep it short.",
    status: "Ready",
    priority: "high",
    rank: 1.5,
    held: false,
    blockers: [{ id: "issue-0", status: "Done" }],
  },
  branch: "factory/FAC-1",
  startedAt: "2026-12-02T09:00:00.000Z",
};

class StartedBuildPaths {
  static async create(): Promise<string> {
    return path.join(await mkdtemp(path.join(tmpdir(), "factory-started-build-")), "started-build.json");
  }
}

describe("StartedBuildFile", () => {
  it("reads back the started Build it wrote", async () => {
    const startedBuildPath = await StartedBuildPaths.create();

    await StartedBuildFile.write(startedBuildPath, STARTED_BUILD);

    assert.deepEqual(await StartedBuildFile.read(startedBuildPath), STARTED_BUILD);
  });

  it("writes the started Build on a single line", async () => {
    const startedBuildPath = await StartedBuildPaths.create();

    await StartedBuildFile.write(startedBuildPath, STARTED_BUILD);

    assert.equal((await readFile(startedBuildPath, "utf8")).trim().split("\n").length, 1);
  });

  it("rejects a started Build that does not match the schema, naming the file", async () => {
    const startedBuildPath = await StartedBuildPaths.create();
    await writeFile(startedBuildPath, JSON.stringify({ ...STARTED_BUILD, branch: "" }));

    await assert.rejects(StartedBuildFile.read(startedBuildPath), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(startedBuildPath));
      assert.match(error.message, /branch/);
      return true;
    });
  });
});
