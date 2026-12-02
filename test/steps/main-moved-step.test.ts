import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { RunRecord } from "../../src/domain/run-record.ts";
import type { PullRequest } from "../../src/ports/code-host.ts";
import { MainMovedStep } from "../../src/steps/main-moved-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";

const MOVED_AT = new Date("2026-12-02T14:00:00.000Z");
const RUN_LINK = "https://github.com/mohasarc/kudospage/actions/runs/45";
const IN_REVIEW_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Let visitors leave kudos",
  description: "Visitors can post a kudos message on a page.",
  status: "In Review",
  priority: "high",
  rank: 1,
  held: false,
  needsOwner: false,
  blockers: [],
};
const OTHER_IN_REVIEW_ISSUE: Issue = { ...IN_REVIEW_ISSUE, id: "issue-2", identifier: "FAC-2", title: "Show kudos on the home page" };
const PULL_REQUEST: PullRequest = {
  number: 7,
  url: "https://code-host.test/pull/7",
  branch: "factory/FAC-1",
  headSha: "head-sha-1",
  body: "## Why\n\nVisitors want to say thanks.\n",
  state: "open",
  fromFork: false,
};
const OTHER_PULL_REQUEST: PullRequest = { ...PULL_REQUEST, number: 8, url: "https://code-host.test/pull/8", branch: "factory/FAC-2", headSha: "head-sha-2" };

const CONFLICT_REPORT =
  "PR #7 conflicts with the default branch, so the Factory could not merge it in. Merge the default branch into factory/FAC-1, resolve the conflicts and commit the merge; do not rebase the branch.";

class UpdateRejectingCodeHost extends FakeCodeHost {
  override updatePullRequestFromMain(pullRequest: PullRequest): ReturnType<FakeCodeHost["updatePullRequestFromMain"]> {
    if (pullRequest.number === PULL_REQUEST.number) return Promise.reject(new Error("Updating factory/FAC-1 failed:\n! [rejected] (fetch first)"));
    return super.updatePullRequestFromMain(pullRequest);
  }
}

class MainMovedScenarios {
  static create(issues: readonly Issue[], pullRequests: readonly PullRequest[], codeHost: FakeCodeHost = new FakeCodeHost()) {
    const tracker = new FakeTracker(issues);
    for (const pullRequest of pullRequests) codeHost.addPullRequest(pullRequest);
    const step = new MainMovedStep({ tracker, codeHost }, { runLink: RUN_LINK, now: () => MOVED_AT, caps: DEFAULT_CAPS });
    return { tracker, codeHost, step };
  }

  static async seedFailedGateRounds(tracker: FakeTracker, failedRoundCount: number): Promise<void> {
    const freshBuild: RunRecord = { step: "build", result: "succeeded", startedAt: "2026-12-02T06:00:00.000Z", endedAt: "2026-12-02T06:30:00.000Z", from: "ready" };
    await tracker.comment(IN_REVIEW_ISSUE.id, RunComment.format(freshBuild));
    for (let round = 1; round <= failedRoundCount; round++) {
      const failedAt = `2026-12-02T0${String(round + 6)}:00:00.000Z`;
      const failure: RunRecord = { step: "gate", result: "failed", startedAt: failedAt, endedAt: failedAt, headSha: `earlier-head-sha-${String(round)}`, report: `Round ${String(round)} failed.` };
      await tracker.comment(IN_REVIEW_ISSUE.id, RunComment.format(failure));
      const fixedAt = `2026-12-02T0${String(round + 6)}:30:00.000Z`;
      const fixBuild: RunRecord = { step: "build", result: "succeeded", startedAt: fixedAt, endedAt: fixedAt, from: "gate" };
      await tracker.comment(IN_REVIEW_ISSUE.id, RunComment.format(fixBuild));
    }
  }
}

describe("MainMovedStep.run", () => {
  it("merges the default branch into every waiting Factory PR and posts a main-moved run comment, with no status change", async () => {
    const { tracker, codeHost, step } = MainMovedScenarios.create([IN_REVIEW_ISSUE, OTHER_IN_REVIEW_ISSUE], [PULL_REQUEST, OTHER_PULL_REQUEST]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [PULL_REQUEST, OTHER_PULL_REQUEST], conflicted: [], escalated: [], failed: [] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, [PULL_REQUEST.number, OTHER_PULL_REQUEST.number]);
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(
      tracker.comments.map((comment) => [comment.issueId, RunComment.parse(comment.body)]),
      [IN_REVIEW_ISSUE, OTHER_IN_REVIEW_ISSUE].map((issue) => [
        issue.id,
        { step: "main-moved", result: "succeeded", startedAt: MOVED_AT.toISOString(), endedAt: MOVED_AT.toISOString(), runLink: RUN_LINK },
      ]),
    );
    assert.ok(tracker.comments[0]?.body.includes("merged it into PR #7 at head-sha-1"));
  });

  it("does nothing without open Factory PRs", async () => {
    const ownerPullRequest: PullRequest = { ...PULL_REQUEST, number: 9, branch: "owner/readme" };
    const { tracker, codeHost, step } = MainMovedScenarios.create([IN_REVIEW_ISSUE], [ownerPullRequest, { ...PULL_REQUEST, state: "merged" }]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [], conflicted: [], escalated: [], failed: [] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("also updates a PR whose Issue waits in Ready for its fix Build, so that Build starts from the moved default branch", async () => {
    const readyIssue: Issue = { ...IN_REVIEW_ISSUE, status: "Ready" };
    const { tracker, codeHost, step } = MainMovedScenarios.create([readyIssue], [PULL_REQUEST]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [PULL_REQUEST], conflicted: [], escalated: [], failed: [] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, [PULL_REQUEST.number]);
    assert.deepEqual(tracker.statusChanges, []);
  });

  it("leaves alone a PR whose Issue is Building, since its fix Build pushes on top of the head it started from", async () => {
    const buildingIssue: Issue = { ...IN_REVIEW_ISSUE, status: "Building" };
    const { tracker, codeHost, step } = MainMovedScenarios.create([buildingIssue], [PULL_REQUEST]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [], conflicted: [], escalated: [], failed: [] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("leaves alone a PR whose Issue is not in the Tracker and updates the others", async () => {
    const { codeHost, step } = MainMovedScenarios.create([OTHER_IN_REVIEW_ISSUE], [PULL_REQUEST, OTHER_PULL_REQUEST]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [OTHER_PULL_REQUEST], conflicted: [], escalated: [], failed: [] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, [OTHER_PULL_REQUEST.number]);
  });

  it("fails the Gate round of a PR that conflicts with the default branch, returning its Issue to Ready with the PR open, and updates the others", async () => {
    const { tracker, codeHost, step } = MainMovedScenarios.create([IN_REVIEW_ISSUE, OTHER_IN_REVIEW_ISSUE], [PULL_REQUEST, OTHER_PULL_REQUEST]);
    codeHost.conflictWithMain(PULL_REQUEST.branch);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [OTHER_PULL_REQUEST], conflicted: [PULL_REQUEST], escalated: [], failed: [] });
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Ready" }]);
    assert.deepEqual(await codeHost.readPullRequest(PULL_REQUEST.number), PULL_REQUEST);
    const conflictComments = tracker.comments.filter((comment) => comment.issueId === IN_REVIEW_ISSUE.id);
    assert.equal(conflictComments.length, 1);
    assert.deepEqual(RunComment.parse(conflictComments[0]?.body ?? ""), {
      step: "gate",
      result: "failed",
      startedAt: MOVED_AT.toISOString(),
      endedAt: MOVED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: PULL_REQUEST.headSha,
      report: CONFLICT_REPORT,
    });
  });

  it("escalates a conflict on the third failed Gate round to the Owner, as a Gate failure does, and reports it as escalated", async () => {
    const { tracker, codeHost, step } = MainMovedScenarios.create([IN_REVIEW_ISSUE], [PULL_REQUEST]);
    await MainMovedScenarios.seedFailedGateRounds(tracker, 2);
    codeHost.conflictWithMain(PULL_REQUEST.branch);
    const commentsBefore = tracker.comments.length;

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [], conflicted: [], escalated: [PULL_REQUEST], failed: [] });
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Backlog" }]);
    assert.deepEqual(tracker.addedLabels, [{ issueId: IN_REVIEW_ISSUE.id, label: "needs-owner" }]);
    assert.deepEqual(codeHost.closedPullRequests, [PULL_REQUEST.number]);
    const escalation = tracker.comments.slice(commentsBefore);
    assert.equal(escalation.length, 1);
    assert.ok(escalation[0]?.body.includes(`Round 3 at ${PULL_REQUEST.headSha}:\n\n${CONFLICT_REPORT}`));
  });

  it("records a PR whose update fails on its Issue and still updates the others", async () => {
    const { tracker, codeHost, step } = MainMovedScenarios.create([IN_REVIEW_ISSUE, OTHER_IN_REVIEW_ISSUE], [PULL_REQUEST, OTHER_PULL_REQUEST], new UpdateRejectingCodeHost());

    const outcome = await step.run();

    const reason = "Updating factory/FAC-1 failed:\n! [rejected] (fetch first)";
    assert.deepEqual(outcome, { updated: [OTHER_PULL_REQUEST], conflicted: [], escalated: [], failed: [{ pullRequest: PULL_REQUEST, reason }] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, [OTHER_PULL_REQUEST.number]);
    assert.deepEqual(tracker.statusChanges, []);
    const failureComments = tracker.comments.filter((comment) => comment.issueId === IN_REVIEW_ISSUE.id);
    assert.equal(failureComments.length, 1);
    assert.deepEqual(RunComment.parse(failureComments[0]?.body ?? ""), {
      step: "main-moved",
      result: "failed",
      startedAt: MOVED_AT.toISOString(),
      endedAt: MOVED_AT.toISOString(),
      runLink: RUN_LINK,
      report: reason,
    });
  });
});
