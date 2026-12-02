import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { TriageInputFile } from "../../src/cli/triage-input-file.ts";
import type { TriageInput } from "../../src/steps/triage-step.ts";

const INPUT: TriageInput = {
  issues: [
    {
      id: "issue-1",
      identifier: "FAC-1",
      title: "Kudos",
      description: "",
      status: "Backlog",
      priority: "none",
      rank: 4,
      held: true,
      needsOwner: false,
      blockers: [{ id: "issue-9", status: "Ready" }],
    },
  ],
  priorities: ["Visitors first"],
  guidance: "Label frontend work frontend.",
};

class TriageInputPaths {
  static async create(): Promise<string> {
    return path.join(await mkdtemp(path.join(tmpdir(), "factory-triage-input-")), "triage-input.json");
  }
}

describe("TriageInputFile", () => {
  it("reads back the Triage input it wrote, with or without guidance", async () => {
    const inputWithoutGuidance: TriageInput = { issues: INPUT.issues, priorities: INPUT.priorities };

    for (const input of [INPUT, inputWithoutGuidance]) {
      const inputPath = await TriageInputPaths.create();
      await TriageInputFile.write(inputPath, input);
      assert.deepEqual(await TriageInputFile.read(inputPath), input);
    }
  });

  it("rejects a Triage input that does not match the schema, naming the file", async () => {
    const inputPath = await TriageInputPaths.create();
    await writeFile(inputPath, JSON.stringify({ ...INPUT, priorities: "Visitors first" }));

    await assert.rejects(TriageInputFile.read(inputPath), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(inputPath));
      assert.match(error.message, /priorities/);
      return true;
    });
  });
});
