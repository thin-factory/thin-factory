import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CommandLineOutput } from "../../src/command-line/thin-factory-command-line.ts";
import { LocalStepStarter } from "../../src/entries/local-step-starter.ts";

class RecordingOutput implements CommandLineOutput {
  text = "";

  write(text: string): void {
    this.text += text;
  }
}

describe("LocalStepStarter.start", () => {
  it("prints the run command for the due Step and its Issue", async () => {
    const output = new RecordingOutput();

    await new LocalStepStarter(output).start({ step: "fix", issue: "KUD-42" });

    assert.equal(output.text, "fix due: thin-factory run fix --issue KUD-42\n");
  });

  it("prints the run command without --issue when no Issue is named", async () => {
    const output = new RecordingOutput();

    await new LocalStepStarter(output).start({ step: "fix" });

    assert.equal(output.text, "fix due: thin-factory run fix\n");
  });
});
