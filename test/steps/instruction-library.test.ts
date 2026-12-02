import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InstructionLibrary } from "../../src/steps/instruction-library.ts";

describe("InstructionLibrary.read", () => {
  it("reads the Build instruction", async () => {
    const instruction = await InstructionLibrary.read("build");

    assert.match(instruction, /^# Build/m);
    assert.match(instruction, /work-to-prs/);
  });

  it("reads the Reviewability Check instruction, which ends in a verdict", async () => {
    const instruction = await InstructionLibrary.read("reviewability-check");

    assert.match(instruction, /^# Reviewability Check/m);
    assert.match(instruction, /"verdict": "pass"/);
    assert.match(instruction, /"verdict": "fail", "report"/);
  });
});
