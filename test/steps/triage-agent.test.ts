import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Issue } from "../../src/domain/issue.ts";
import type { HarnessResult } from "../../src/ports/harness.ts";
import { InstructionLibrary } from "../../src/steps/instruction-library.ts";
import { TriageAgent } from "../../src/steps/triage-agent.ts";
import type { TriageInput } from "../../src/steps/triage-step.ts";
import { FakeHarness } from "../fakes/fake-harness.ts";

const PROJECT_DIRECTORY = "/work/kudospage";
const BACKLOG_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Kudos",
  description: "Visitors can post a kudos message.",
  status: "Backlog",
  priority: "none",
  rank: 4,
  held: false,
  needsOwner: true,
  blockers: [],
};
const INPUT: TriageInput = { issues: [BACKLOG_ISSUE], priorities: ["Visitors first", "No new dependencies"], guidance: "Label frontend work frontend." };
const PROPOSAL = { issueId: BACKLOG_ISSUE.id, fieldWrites: { priority: "high" }, labels: ["frontend"], rank: 1, ready: false };

class TriageAgentScenarios {
  static proposals(proposals: unknown): HarnessResult {
    return { succeeded: true, output: `Triaged.\n\n\`\`\`json\n${JSON.stringify(proposals)}\n\`\`\`\n` };
  }

  static create(harnessResult: HarnessResult) {
    const harness = new FakeHarness([harnessResult]);
    return { harness, agent: new TriageAgent(harness, PROJECT_DIRECTORY) };
  }
}

describe("TriageAgent.run", () => {
  it("runs the Triage instruction on the input's Issues, priorities and guidance in the project directory", async () => {
    const { harness, agent } = TriageAgentScenarios.create(TriageAgentScenarios.proposals([PROPOSAL]));
    const instruction = await InstructionLibrary.read("triage");

    const result = await agent.run(INPUT);

    assert.deepEqual(result, { kind: "proposals", proposals: [PROPOSAL] });
    const request = harness.requests[0];
    assert.ok(request);
    assert.equal(request.workingDirectory, PROJECT_DIRECTORY);
    assert.ok(request.prompt.startsWith(instruction));
    assert.ok(request.prompt.includes("## Priorities\n\n- Visitors first\n- No new dependencies"));
    assert.ok(request.prompt.includes("## Project guidance\n\nLabel frontend work frontend."));
    assert.ok(request.prompt.includes(`## Backlog Issues\n\n${JSON.stringify(INPUT.issues, null, 2)}`));
  });

  it("says the Project has no priorities and leaves out the guidance when there are none", async () => {
    const { harness, agent } = TriageAgentScenarios.create(TriageAgentScenarios.proposals([]));

    await agent.run({ issues: [BACKLOG_ISSUE], priorities: [] });

    const prompt = harness.requests[0]?.prompt ?? "";
    assert.ok(prompt.includes("## Priorities\n\nNone."));
    assert.ok(!prompt.includes("## Project guidance"));
  });
});

describe("TriageAgent.run failures", () => {
  it("gives a failed result when the Harness does not succeed", async () => {
    const { agent } = TriageAgentScenarios.create({ succeeded: false, output: "Rate limited." });

    const result = await agent.run(INPUT);

    assert.ok(result.kind === "failed");
    assert.match(result.report, /Rate limited\./);
  });

  it("gives a failed result when the Harness throws", async () => {
    const agent = new TriageAgent(new FakeHarness([]), PROJECT_DIRECTORY);

    const result = await agent.run(INPUT);

    assert.deepEqual(result, { kind: "failed", report: "The Harness threw: FakeHarness has no scripted result left" });
  });
});
