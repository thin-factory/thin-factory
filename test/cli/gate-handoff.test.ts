import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { GateHandoff } from "../../src/cli/gate-handoff.ts";

class GateHandoffs {
  static async create(): Promise<GateHandoff> {
    return new GateHandoff(path.join(await mkdtemp(path.join(tmpdir(), "factory-gate-handoff-")), "handoff"));
  }

  static async withResultText(resultText: string): Promise<GateHandoff> {
    const handoff = await GateHandoffs.create();
    await mkdir(path.dirname(handoff.resultPath), { recursive: true });
    await writeFile(handoff.resultPath, resultText);
    return handoff;
  }

  static async failReport(handoff: GateHandoff): Promise<string> {
    const result = await handoff.readResult();
    assert.equal(result.verdict, "fail");
    return result.report;
  }
}

describe("GateHandoff", () => {
  it("writes the result inside its directory", async () => {
    const handoff = await GateHandoffs.create();

    await handoff.write({ verdict: "pass" });

    assert.equal(path.basename(path.dirname(handoff.resultPath)), "handoff");
  });

  it("reads back the pass or fail result it wrote", async () => {
    const failResult = { verdict: "fail", report: "The PR description has no before and after." } as const;

    for (const result of [{ verdict: "pass" } as const, failResult]) {
      const handoff = await GateHandoffs.create();
      await handoff.write(result);
      assert.deepEqual(await handoff.readResult(), result);
    }
  });
});

describe("GateHandoff.readResult of a bad handoff", () => {
  it("reads a fail when the agent job handed off no result", async () => {
    assert.match(await GateHandoffs.failReport(await GateHandoffs.create()), /handed off no Reviewability result/);
  });

  it("reads a fail when the result is not valid JSON", async () => {
    assert.match(await GateHandoffs.failReport(await GateHandoffs.withResultText("{ verdict: pass")), /not valid JSON/);
  });

  it("reads a fail naming the problem when the result does not match the schema", async () => {
    const handoff = await GateHandoffs.withResultText(JSON.stringify({ verdict: "fail" }));

    assert.match(await GateHandoffs.failReport(handoff), /does not match the schema[\s\S]*report/);
  });
});
