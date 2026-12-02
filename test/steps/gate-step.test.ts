import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import type { PullRequest } from "../../src/ports/code-host.ts";
import { GateStep, type StartedGate } from "../../src/steps/gate-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";

const IN_REVIEW_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Let visitors leave kudos",
  description: "Visitors can post a kudos message on a page.",
  status: "In Review",
  priority: "high",
  rank: 1,
  held: false,
  blockers: [],
};

const STARTED_AT = new Date("2026-12-02T10:00:00.000Z");
const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/43";
const HEAD_SHA = "head-sha-1";
const PULL_REQUEST: PullRequest = {
  number: 7,
  url: "https://code-host.test/pull/7",
  branch: "factory/FAC-1",
  headSha: HEAD_SHA,
  body: "## Why\n\nVisitors want to say thanks.\n",
  state: "open",
  fromFork: false,
};
const STARTED_GATE: StartedGate = {
  issue: IN_REVIEW_ISSUE,
  pullRequestNumber: PULL_REQUEST.number,
  headSha: HEAD_SHA,
  pullRequestBody: PULL_REQUEST.body,
  startedAt: STARTED_AT.toISOString(),
};

class GateScenarios {
  static create(pullRequest: PullRequest = PULL_REQUEST) {
    const tracker = new FakeTracker([IN_REVIEW_ISSUE]);
    const codeHost = new FakeCodeHost();
    codeHost.addPullRequest(pullRequest);
    const step = new GateStep({ tracker, codeHost }, { runLink: RUN_LINK, now: () => STARTED_AT, caps: DEFAULT_CAPS });
    return { tracker, codeHost, step };
  }
}

describe("GateStep.start", () => {
  it("starts the Gate of the PR's Issue at its head SHA once its checks passed, without a Status change", async () => {
    const { tracker, codeHost, step } = GateScenarios.create();
    codeHost.setChecks(HEAD_SHA, { state: "passed", summary: "All 2 checks passed." });

    const outcome = await step.start(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "started", startedGate: STARTED_GATE });
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("rejects a PR whose branch names no Issue in the Tracker, naming the identifier and the PR", async () => {
    const { step } = GateScenarios.create({ ...PULL_REQUEST, branch: "factory/FAC-404" });

    await assert.rejects(step.start(PULL_REQUEST.number), /FAC-404.*#7/);
  });
});
