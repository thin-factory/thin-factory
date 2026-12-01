import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InstructionLibrary } from "../../src/steps/instruction-library.ts";

describe("InstructionLibrary.read", () => {
  it("reads the Build instruction", async () => {
    const instruction = await InstructionLibrary.read("build");

    assert.match(instruction, /^# Build/m);
    assert.match(instruction, /work-to-prs/);
  });
});
