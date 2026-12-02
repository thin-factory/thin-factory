import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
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

class MainMovedScenarios {
  static create(issues: readonly Issue[], pullRequests: readonly PullRequest[]) {
    const tracker = new FakeTracker(issues);
    const codeHost = new FakeCodeHost();
    for (const pullRequest of pullRequests) codeHost.addPullRequest(pullRequest);
    const step = new MainMovedStep({ tracker, codeHost }, { runLink: RUN_LINK, now: () => MOVED_AT, caps: DEFAULT_CAPS });
    return { tracker, codeHost, step };
  }
}

describe("MainMovedStep.run", () => {
  it("merges the default branch into every waiting Factory PR and posts a main-moved run comment, with no status change", async () => {
    const { tracker, codeHost, step } = MainMovedScenarios.create([IN_REVIEW_ISSUE, OTHER_IN_REVIEW_ISSUE], [PULL_REQUEST, OTHER_PULL_REQUEST]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [PULL_REQUEST, OTHER_PULL_REQUEST] });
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

    assert.deepEqual(outcome, { updated: [] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("also updates a PR whose Issue waits in Ready for its fix Build, so that Build starts from the moved default branch", async () => {
    const readyIssue: Issue = { ...IN_REVIEW_ISSUE, status: "Ready" };
    const { tracker, codeHost, step } = MainMovedScenarios.create([readyIssue], [PULL_REQUEST]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [PULL_REQUEST] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, [PULL_REQUEST.number]);
    assert.deepEqual(tracker.statusChanges, []);
  });

  it("leaves alone a PR whose Issue is Building, since its fix Build pushes on top of the head it started from", async () => {
    const buildingIssue: Issue = { ...IN_REVIEW_ISSUE, status: "Building" };
    const { tracker, codeHost, step } = MainMovedScenarios.create([buildingIssue], [PULL_REQUEST]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("leaves alone a PR whose Issue is not in the Tracker and updates the others", async () => {
    const { codeHost, step } = MainMovedScenarios.create([OTHER_IN_REVIEW_ISSUE], [PULL_REQUEST, OTHER_PULL_REQUEST]);

    const outcome = await step.run();

    assert.deepEqual(outcome, { updated: [OTHER_PULL_REQUEST] });
    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, [OTHER_PULL_REQUEST.number]);
  });
});
