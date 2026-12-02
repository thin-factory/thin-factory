import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { GateHandoff } from "../../src/cli/gate-handoff.ts";

class GateHandoffs {
  static async create(): Promise<GateHandoff> {
    return new GateHandoff(path.join(await mkdtemp(path.join(tmpdir(), "factory-gate-handoff-")), "handoff"));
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
