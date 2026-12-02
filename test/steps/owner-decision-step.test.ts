import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { RunRecord } from "../../src/domain/run-record.ts";
import type { PullRequest } from "../../src/ports/code-host.ts";
import { OwnerDecisionStep } from "../../src/steps/owner-decision-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";

const OWNER = "mohasarc";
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
const DECIDED_AT = new Date("2026-12-02T12:00:00.000Z");
const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/44";
const HEAD_SHA = "head-sha-2";
const PULL_REQUEST: PullRequest = {
  number: 7,
  url: "https://code-host.test/pull/7",
  branch: "factory/FAC-1",
  headSha: HEAD_SHA,
  body: "## Why\n\nVisitors want to say thanks.\n",
  state: "open",
  fromFork: false,
};

class OwnerDecisionScenarios {
  static create(pullRequest: PullRequest = PULL_REQUEST, issue: Issue = IN_REVIEW_ISSUE) {
    const tracker = new FakeTracker([issue]);
    const codeHost = new FakeCodeHost();
    codeHost.addPullRequest(pullRequest);
    const step = new OwnerDecisionStep({ tracker, codeHost }, { runLink: RUN_LINK, now: () => DECIDED_AT, caps: DEFAULT_CAPS, owners: [OWNER] });
    return { tracker, codeHost, step };
  }

  static async recordGate(tracker: FakeTracker, result: RunRecord["result"], headSha: string): Promise<void> {
    const record: RunRecord = { step: "gate", result, startedAt: "2026-12-02T11:00:00.000Z", endedAt: "2026-12-02T11:00:00.000Z", headSha };
    await tracker.comment(IN_REVIEW_ISSUE.id, RunComment.format(record));
  }
}

describe("OwnerDecisionStep.run", () => {
  it("merges the PR on an Owner approval of a head the Gate passed, sets the Issue to Done and posts a run comment", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await OwnerDecisionScenarios.recordGate(tracker, "succeeded", HEAD_SHA);
    await codeHost.approve(PULL_REQUEST.number, OWNER);
    const commentsBefore = tracker.comments.length;

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "merged", issue: IN_REVIEW_ISSUE });
    assert.deepEqual(codeHost.mergedPullRequests, [PULL_REQUEST.number]);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Done" }]);
    const runComments = tracker.comments.slice(commentsBefore);
    assert.equal(runComments.length, 1);
    assert.deepEqual(RunComment.parse(runComments[0]?.body ?? ""), {
      step: "owner-decision",
      result: "succeeded",
      startedAt: DECIDED_AT.toISOString(),
      endedAt: DECIDED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: HEAD_SHA,
    });
    assert.ok(runComments[0]?.body.includes(`PR #7 at ${HEAD_SHA}`));
  });

  it("decides nothing without an Owner approval", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await OwnerDecisionScenarios.recordGate(tracker, "succeeded", HEAD_SHA);
    const commentsBefore = tracker.comments.length;

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "no-decision" });
    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, []);
    assert.equal(tracker.comments.length, commentsBefore);
    assert.deepEqual(codeHost.pullRequestComments, []);
  });

  it("decides nothing on an approval by someone who is not an Owner", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await OwnerDecisionScenarios.recordGate(tracker, "succeeded", HEAD_SHA);
    await codeHost.approve(PULL_REQUEST.number, "someone-else");

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "no-decision" });
    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, []);
  });

  it("waits with a comment on the PR when the Gate passed only an earlier head of the approved PR", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await OwnerDecisionScenarios.recordGate(tracker, "succeeded", "head-sha-1");
    await codeHost.approve(PULL_REQUEST.number, OWNER);
    const commentsBefore = tracker.comments.length;

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "waiting-for-gate" });
    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, []);
    assert.equal(tracker.comments.length, commentsBefore);
    const [waitingComment, ...otherComments] = codeHost.pullRequestComments;
    assert.ok(waitingComment);
    assert.deepEqual(otherComments, []);
    assert.equal(waitingComment.pullRequestNumber, PULL_REQUEST.number);
    assert.ok(waitingComment.body.includes(HEAD_SHA));
  });

  it("waits when the latest Gate of the approved head failed", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await OwnerDecisionScenarios.recordGate(tracker, "failed", HEAD_SHA);
    await codeHost.approve(PULL_REQUEST.number, OWNER);

    assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "waiting-for-gate" });
    assert.deepEqual(codeHost.mergedPullRequests, []);
  });

  it("ignores the close of an escalated PR, whose Issue the Gate already returned to Backlog", async () => {
    const escalatedIssue: Issue = { ...IN_REVIEW_ISSUE, status: "Backlog" };
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create({ ...PULL_REQUEST, state: "closed" }, escalatedIssue);
    await codeHost.approve(PULL_REQUEST.number, OWNER);
    await OwnerDecisionScenarios.recordGate(tracker, "failed", HEAD_SHA);
    const commentsBefore = tracker.comments.length;

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "no-decision" });
    assert.deepEqual(tracker.statusChanges, []);
    assert.equal(tracker.comments.length, commentsBefore);
    assert.deepEqual(codeHost.pullRequestComments, []);
  });

  it("decides nothing on an approved PR whose Issue is not In Review", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create(PULL_REQUEST, { ...IN_REVIEW_ISSUE, status: "Ready" });
    await OwnerDecisionScenarios.recordGate(tracker, "succeeded", HEAD_SHA);
    await codeHost.approve(PULL_REQUEST.number, OWNER);

    assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" });
    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, []);
  });

  it("decides nothing on an approved PR that is no longer open", async () => {
    for (const state of ["closed", "merged"] as const) {
      const { tracker, codeHost, step } = OwnerDecisionScenarios.create({ ...PULL_REQUEST, state });
      await OwnerDecisionScenarios.recordGate(tracker, "succeeded", HEAD_SHA);
      await codeHost.approve(PULL_REQUEST.number, OWNER);

      assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" }, `on a ${state} PR`);
      assert.deepEqual(codeHost.mergedPullRequests, []);
      assert.deepEqual(codeHost.pullRequestComments, []);
    }
  });

  it("decides nothing on approved PRs that are not Factory PRs, such as the Owner's own or a fork's", async () => {
    const ownerPullRequest = { ...PULL_REQUEST, branch: "kudos-copy" };
    const forkPullRequest = { ...PULL_REQUEST, fromFork: true };

    for (const pullRequest of [ownerPullRequest, forkPullRequest]) {
      const { tracker, codeHost, step } = OwnerDecisionScenarios.create(pullRequest);
      await OwnerDecisionScenarios.recordGate(tracker, "succeeded", HEAD_SHA);
      await codeHost.approve(PULL_REQUEST.number, OWNER);

      assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" }, `on ${pullRequest.branch}`);
      assert.deepEqual(codeHost.mergedPullRequests, []);
    }
  });
});
