import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { GithubOutputStepStarter } from "../../src/entries/github-output-step-starter.ts";

class GithubOutputFile {
  static async withSelectedSteps(): Promise<string> {
    const outputFile = path.join(await mkdtemp(path.join(tmpdir(), "thin-factory-github-output-")), "output");
    await writeFile(outputFile, 'steps=["gate"]\n');
    return outputFile;
  }
}

describe("GithubOutputStepStarter.start", () => {
  it("appends every due Step, with its Issue when named, to GITHUB_OUTPUT as one start_requests JSON list", async () => {
    const outputFile = await GithubOutputFile.withSelectedSteps();

    await new GithubOutputStepStarter(outputFile).start([{ step: "build", issue: "KUD-42" }, { step: "fix" }]);

    assert.equal(await readFile(outputFile, "utf8"), 'steps=["gate"]\nstart_requests=[{"step":"build","issue":"KUD-42"},{"step":"fix"}]\n');
  });

  it("appends nothing when no Step is due", async () => {
    const outputFile = await GithubOutputFile.withSelectedSteps();

    await new GithubOutputStepStarter(outputFile).start([]);

    assert.equal(await readFile(outputFile, "utf8"), 'steps=["gate"]\n');
  });
});
