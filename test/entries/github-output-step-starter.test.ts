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
  it("appends the due Step and its Issue to GITHUB_OUTPUT", async () => {
    const outputFile = await GithubOutputFile.withSelectedSteps();

    await new GithubOutputStepStarter(outputFile).start([{ step: "fix", issue: "KUD-42" }]);

    assert.equal(await readFile(outputFile, "utf8"), 'steps=["gate"]\nstart_step=fix\nstart_issue=KUD-42\n');
  });

  it("appends only the due Step when no Issue is named", async () => {
    const outputFile = await GithubOutputFile.withSelectedSteps();

    await new GithubOutputStepStarter(outputFile).start([{ step: "fix" }]);

    assert.equal(await readFile(outputFile, "utf8"), 'steps=["gate"]\nstart_step=fix\n');
  });
});
