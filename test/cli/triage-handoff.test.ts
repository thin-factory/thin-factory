import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { TriageHandoff } from "../../src/cli/triage-handoff.ts";

const PROPOSAL = {
  issueId: "issue-1",
  fieldWrites: { priority: "high" },
  labels: ["frontend"],
  rank: 1,
  ready: true,
  suggestion: "Split moderation into its own Issue.",
} as const;

class TriageHandoffs {
  static async create(): Promise<TriageHandoff> {
    return new TriageHandoff(path.join(await mkdtemp(path.join(tmpdir(), "factory-triage-handoff-")), "handoff"));
  }

  static async withProposalsText(proposalsText: string): Promise<TriageHandoff> {
    const handoff = await TriageHandoffs.create();
    await mkdir(path.dirname(handoff.proposalsPath), { recursive: true });
    await writeFile(handoff.proposalsPath, proposalsText);
    return handoff;
  }

  static async failedReport(handoff: TriageHandoff): Promise<string> {
    const result = await handoff.readResult();
    assert.ok(result.kind === "failed");
    return result.report;
  }
}

describe("TriageHandoff", () => {
  it("writes proposals.json inside its directory", async () => {
    const handoff = await TriageHandoffs.create();

    await handoff.write({ kind: "proposals", proposals: [PROPOSAL] });

    assert.equal(path.basename(handoff.proposalsPath), "proposals.json");
    assert.equal(path.basename(path.dirname(handoff.proposalsPath)), "handoff");
  });

  it("reads back the proposals or the failed result it wrote", async () => {
    for (const result of [{ kind: "proposals", proposals: [PROPOSAL] } as const, { kind: "failed", report: "The Harness did not succeed." } as const]) {
      const handoff = await TriageHandoffs.create();
      await handoff.write(result);
      assert.deepEqual(await handoff.readResult(), result);
    }
  });
});

describe("TriageHandoff.readResult of a bad handoff", () => {
  it("reads a failed result when the agent job handed off no proposals", async () => {
    assert.match(await TriageHandoffs.failedReport(await TriageHandoffs.create()), /handed off no Triage result/);
  });

  it("reads a failed result when proposals.json is not valid JSON", async () => {
    assert.match(await TriageHandoffs.failedReport(await TriageHandoffs.withProposalsText("[{ issueId")), /not valid JSON/);
  });

  it("reads a failed result naming the problem when proposals.json does not match the schema", async () => {
    const handoff = await TriageHandoffs.withProposalsText(JSON.stringify({ kind: "proposals", proposals: [{ ...PROPOSAL, ready: "yes" }] }));

    assert.match(await TriageHandoffs.failedReport(handoff), /does not match the schema[\s\S]*ready/);
  });
});
