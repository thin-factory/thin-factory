import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DEFAULT_CAPS } from "../src/domain/caps.ts";
import type { Issue } from "../src/domain/issue.ts";
import { RunComment } from "../src/domain/run-comment.ts";
import { BuildAgent } from "../src/steps/build-agent.ts";
import { BuildStep } from "../src/steps/build-step.ts";
import { FakeCodeHost } from "./fakes/fake-code-host.ts";
import { FakeHarness } from "./fakes/fake-harness.ts";
import { FakeTracker } from "./fakes/fake-tracker.ts";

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

describe("Main Loop on fakes", () => {
  it("builds a Ready Issue into an open PR with a run comment", async () => {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-main-loop-"));
    await writeFile(path.join(projectDirectory, BRIEF_PATH), "## Why\n\nVisitors want to say thanks.\n");
    const buildResult = { kind: "pull-request", branch: "factory/FAC-1", title: READY_ISSUE.title, briefPath: BRIEF_PATH };
    const tracker = new FakeTracker([READY_ISSUE]);
    const codeHost = new FakeCodeHost();
    const harness = new FakeHarness([{ succeeded: true, output: `\`\`\`json\n${JSON.stringify(buildResult)}\n\`\`\`` }]);
    const step = new BuildStep({ tracker, codeHost }, { now: () => new Date(), caps: DEFAULT_CAPS });
    const agent = new BuildAgent(harness, { projectDirectory, checkCommands: [] });

    const startOutcome = await step.start();
    assert.equal(startOutcome.kind, "started");
    const report = await agent.run(startOutcome.startedBuild.issue, startOutcome.startedBuild.branch);
    await step.finish(startOutcome.startedBuild, report, projectDirectory);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "In Review");
    assert.deepEqual(
      codeHost.openedPullRequests.map((draft) => draft.branch),
      ["factory/FAC-1"],
    );
    assert.equal(tracker.pullRequestLinks.length, 1);
    assert.deepEqual(
      tracker.comments.map((comment) => RunComment.parse(comment.body)?.step),
      ["build"],
    );
  });
});
