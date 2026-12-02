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
    needsOwner: false,
    blockers: [{ id: "issue-0", status: "Done" }],
  },
  branch: "factory/FAC-1",
  startedAt: "2026-12-02T09:00:00.000Z",
  issueComments: [],
  from: "ready",
};

const FIX_PULL_REQUEST = { number: 7, url: "https://github.com/mohasarc/kudospage/pull/7" };
const GATE_REPORT = "The PR description has no before and after.\n\nAdd screenshots.";
const FIX_BUILD: StartedBuild = { ...STARTED_BUILD, from: "gate", pullRequest: FIX_PULL_REQUEST, gateReport: GATE_REPORT };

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

  it("reads back the fix Build it wrote, with its PR and Gate report", async () => {
    const startedBuildPath = await StartedBuildPaths.create();

    await StartedBuildFile.write(startedBuildPath, FIX_BUILD);

    assert.deepEqual(await StartedBuildFile.read(startedBuildPath), FIX_BUILD);
  });

  it("reads back the Issue comments of the started Build it wrote, in order", async () => {
    const startedBuildPath = await StartedBuildPaths.create();
    const issueComments = [
      { body: "Kudos are public.", createdAt: "2026-12-01T08:00:00.000Z" },
      { body: "The Owner sent PR #7 back to be reimplemented:\n\nKeep the kudos short.", createdAt: "2026-12-02T08:00:00.000Z" },
    ];
    const startedBuild: StartedBuild = { ...STARTED_BUILD, issueComments };

    await StartedBuildFile.write(startedBuildPath, startedBuild);

    assert.deepEqual(await StartedBuildFile.read(startedBuildPath), startedBuild);
  });

  it("rejects a fix Build without a Gate report or a PR", async () => {
    const withoutGateReport = { ...STARTED_BUILD, from: "gate", pullRequest: FIX_PULL_REQUEST };
    const withEmptyGateReport = { ...withoutGateReport, gateReport: "" };
    const withoutPullRequest = { ...STARTED_BUILD, from: "gate", gateReport: GATE_REPORT };

    for (const invalidFixBuild of [withoutGateReport, withEmptyGateReport, withoutPullRequest]) {
      const startedBuildPath = await StartedBuildPaths.create();
      await writeFile(startedBuildPath, JSON.stringify(invalidFixBuild));

      await assert.rejects(StartedBuildFile.read(startedBuildPath), /Invalid started Build/);
    }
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
