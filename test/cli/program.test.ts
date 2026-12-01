import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { FactoryProgram } from "../../src/cli/program.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { BuildStep } from "../../src/steps/build-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeHarness } from "../fakes/fake-harness.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";

const READY_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Let visitors leave kudos",
  description: "Visitors can post a kudos message on a page.",
  status: "Ready",
  priority: "medium",
  rank: 1,
};

const BRIEF_PATH = "decision-brief.md";

class BuildScenarios {
  static async withReadyIssue(): Promise<{ readonly tracker: FakeTracker; readonly step: BuildStep }> {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-program-"));
    await writeFile(path.join(projectDirectory, BRIEF_PATH), "## Why\n");
    const buildResult = { kind: "pull-request", branch: "factory/FAC-1", title: READY_ISSUE.title, briefPath: BRIEF_PATH };
    const tracker = new FakeTracker([READY_ISSUE]);
    const harness = new FakeHarness([{ succeeded: true, output: `\`\`\`json\n${JSON.stringify(buildResult)}\n\`\`\`` }]);
    const step = new BuildStep({ tracker, codeHost: new FakeCodeHost(), harness }, { projectDirectory, now: () => new Date() });
    return { tracker, step };
  }
}

describe("FactoryProgram", () => {
  it("lists the build command in its help", async () => {
    const { step } = await BuildScenarios.withReadyIssue();

    const help = FactoryProgram.create({ buildStep: () => Promise.resolve(step) }).helpInformation();

    assert.match(help, /^\s+build\b/m);
  });

  it("runs the BuildStep from the composition root on build", async () => {
    const { tracker, step } = await BuildScenarios.withReadyIssue();

    await FactoryProgram.create({ buildStep: () => Promise.resolve(step) }).parseAsync(["build"], { from: "user" });

    assert.equal(tracker.issue(READY_ISSUE.id).status, "In Review");
  });
});
