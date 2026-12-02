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
  needsOwner: false,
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

  it("decides nothing on an approved PR that is closed", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create({ ...PULL_REQUEST, state: "closed" });
    await OwnerDecisionScenarios.recordGate(tracker, "succeeded", HEAD_SHA);
    await codeHost.approve(PULL_REQUEST.number, OWNER);

    assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" });
    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(codeHost.pullRequestComments, []);
    assert.deepEqual(tracker.statusChanges, []);
  });

  it("sets the Issue of a PR merged without the Factory recording it to Done and posts a run comment", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create({ ...PULL_REQUEST, state: "merged" });

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "merge-recorded", issue: IN_REVIEW_ISSUE });
    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Done" }]);
    const [runComment, ...otherComments] = tracker.comments;
    assert.deepEqual(otherComments, []);
    assert.deepEqual(RunComment.parse(runComment?.body ?? ""), {
      step: "owner-decision",
      result: "succeeded",
      startedAt: DECIDED_AT.toISOString(),
      endedAt: DECIDED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: HEAD_SHA,
    });
    assert.ok(runComment?.body.includes("PR #7"));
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

  it("decides nothing on an earlier merged PR of an Issue whose newer PR is open, merged or closed", async () => {
    for (const newerState of ["open", "merged", "closed"] as const) {
      const { tracker, codeHost, step } = OwnerDecisionScenarios.create({ ...PULL_REQUEST, state: "merged" });
      codeHost.addPullRequest({ ...PULL_REQUEST, number: 8, url: "https://code-host.test/pull/8", headSha: "head-sha-3", state: newerState });

      assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" }, `with a newer ${newerState} PR`);
      assert.deepEqual(tracker.statusChanges, []);
      assert.deepEqual(tracker.comments, []);
    }
  });
});

describe("OwnerDecisionStep.run on /reimplement", () => {
  const note = "Store kudos per page, not globally.";

  it("closes the PR with its branch, posts the Owner's note on the Issue, returns the Issue to Ready and posts a run comment", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.requestReimplement(PULL_REQUEST.number, OWNER, note);

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "reimplemented", issue: IN_REVIEW_ISSUE });
    assert.deepEqual(codeHost.closedPullRequests, [PULL_REQUEST.number]);
    assert.deepEqual(codeHost.deletedBranches, [PULL_REQUEST.branch]);
    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Ready" }]);
    const [noteComment, runComment, ...otherComments] = tracker.comments;
    assert.deepEqual(otherComments, []);
    assert.ok(noteComment);
    assert.equal(RunComment.parse(noteComment.body), undefined);
    assert.ok(noteComment.body.includes("PR #7"));
    assert.ok(noteComment.body.endsWith(`\n\n${note}`));
    assert.deepEqual(RunComment.parse(runComment?.body ?? ""), {
      step: "owner-decision",
      result: "succeeded",
      startedAt: DECIDED_AT.toISOString(),
      endedAt: DECIDED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: HEAD_SHA,
    });
  });

  it("closes the PR and posts the note before returning the Issue to Ready, so a Build started from Ready reads the note", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.requestReimplement(PULL_REQUEST.number, OWNER, note);
    const writesBeforeReady: unknown[] = [];
    const setStatus = tracker.setStatus.bind(tracker);
    tracker.setStatus = (issueId, status) => {
      writesBeforeReady.push({ closed: codeHost.closedPullRequests.length, comments: tracker.comments.length });
      return setStatus(issueId, status);
    };

    await step.run(PULL_REQUEST.number);

    assert.deepEqual(writesBeforeReady, [{ closed: 1, comments: 1 }]);
  });

  it("says the Owner left no note on a /reimplement without one", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.requestReimplement(PULL_REQUEST.number, OWNER, "");

    await step.run(PULL_REQUEST.number);

    assert.match(tracker.comments[0]?.body ?? "", /no note/);
  });

  it("decides nothing on the close event its own reimplement close triggers, whose Issue is already Ready", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.requestReimplement(PULL_REQUEST.number, OWNER, note);
    await step.run(PULL_REQUEST.number);
    const commentsAfterReimplement = tracker.comments.length;

    const closeEventOutcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(closeEventOutcome, { kind: "no-decision" });
    assert.deepEqual(codeHost.closedPullRequests, [PULL_REQUEST.number]);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Ready" }]);
    assert.equal(tracker.comments.length, commentsAfterReimplement);
  });

  it("decides nothing on a /reimplement by someone who is not an Owner", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.requestReimplement(PULL_REQUEST.number, "someone-else", note);

    assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" });
    assert.deepEqual(codeHost.closedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(tracker.comments, []);
  });
});

describe("OwnerDecisionStep.run on /reject", () => {
  const reason = "Kudos belong in the guestbook instead.";

  it("closes the PR, cancels the Issue and records the Owner's reason in a run comment", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.requestReject(PULL_REQUEST.number, OWNER, reason);

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "rejected", issue: IN_REVIEW_ISSUE });
    assert.deepEqual(codeHost.closedPullRequests, [PULL_REQUEST.number]);
    assert.deepEqual(codeHost.deletedBranches, []);
    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Canceled" }]);
    const [runComment, ...otherComments] = tracker.comments;
    assert.deepEqual(otherComments, []);
    assert.deepEqual(RunComment.parse(runComment?.body ?? ""), {
      step: "owner-decision",
      result: "succeeded",
      startedAt: DECIDED_AT.toISOString(),
      endedAt: DECIDED_AT.toISOString(),
      runLink: RUN_LINK,
      headSha: HEAD_SHA,
    });
    assert.ok(runComment?.body.includes("PR #7"));
    assert.ok(runComment?.body.includes(reason));
  });

  it("records that the Owner gave no reason on a /reject without one", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.requestReject(PULL_REQUEST.number, OWNER);

    await step.run(PULL_REQUEST.number);

    assert.match(tracker.comments[0]?.body ?? "", /No reason given/);
  });

  it("decides nothing on a /reject by someone who is not an Owner", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.requestReject(PULL_REQUEST.number, "someone-else", reason);

    assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" });
    assert.deepEqual(codeHost.closedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, []);
  });
});

describe("OwnerDecisionStep.run on a closed PR", () => {
  it("cancels the Issue with no reason given when an Owner closed the PR without merging it", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.closeAs(PULL_REQUEST.number, OWNER);

    const outcome = await step.run(PULL_REQUEST.number);

    assert.deepEqual(outcome, { kind: "rejected", issue: IN_REVIEW_ISSUE });
    assert.deepEqual(codeHost.closedPullRequests, []);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Canceled" }]);
    const [runComment, ...otherComments] = tracker.comments;
    assert.deepEqual(otherComments, []);
    assert.equal(RunComment.parse(runComment?.body ?? "")?.step, "owner-decision");
    assert.match(runComment?.body ?? "", /No reason given/);
  });

  it("decides nothing when someone who is not an Owner closed the PR", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    await codeHost.closeAs(PULL_REQUEST.number, "someone-else");

    assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" });
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("decides nothing on a late event on an earlier closed PR, whatever it carries, while the Issue's newer PR is open, merged or Owner-closed", async () => {
    const newerPullRequest: PullRequest = { ...PULL_REQUEST, number: 8, url: "https://code-host.test/pull/8", headSha: "head-sha-3" };
    const earlierPullRequestHistories = [
      async (codeHost: FakeCodeHost) => {
        await codeHost.closeAs(PULL_REQUEST.number, OWNER);
      },
      async (codeHost: FakeCodeHost) => {
        await codeHost.requestReimplement(PULL_REQUEST.number, OWNER, "Start over.");
        await codeHost.closeAs(PULL_REQUEST.number, OWNER);
      },
    ];
    const newerPullRequestEndings = [
      { name: "open", end: () => Promise.resolve() },
      { name: "merged", end: (codeHost: FakeCodeHost) => codeHost.mergePullRequest(newerPullRequest.number, newerPullRequest.headSha) },
      { name: "Owner-closed", end: (codeHost: FakeCodeHost) => codeHost.closeAs(newerPullRequest.number, OWNER) },
    ];

    for (const earlierPullRequestHistory of earlierPullRequestHistories) {
      for (const { name, end } of newerPullRequestEndings) {
        const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
        await earlierPullRequestHistory(codeHost);
        codeHost.addPullRequest(newerPullRequest);
        await end(codeHost);

        assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" }, `with a newer ${name} PR`);
        assert.deepEqual(tracker.statusChanges, []);
        assert.deepEqual(tracker.comments, []);
        assert.deepEqual(codeHost.deletedBranches, []);
      }
    }
  });
});

describe("OwnerDecisionStep.run on the Factory's own closes under the Owner's token", () => {
  class FailingOnce {
    static setStatus(tracker: FakeTracker): void {
      const setStatus = tracker.setStatus.bind(tracker);
      let hasFailed = false;
      tracker.setStatus = (issueId, status) => {
        if (hasFailed) return setStatus(issueId, status);
        hasFailed = true;
        return Promise.reject(new Error("Linear is down"));
      };
    }
  }

  it("decides nothing on the close of an escalated PR, whose Issue the Gate returned to Backlog", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create(PULL_REQUEST, { ...IN_REVIEW_ISSUE, status: "Backlog" });
    codeHost.tokenLogin = OWNER;
    await codeHost.closePullRequest(PULL_REQUEST.number);

    assert.deepEqual(await step.run(PULL_REQUEST.number), { kind: "no-decision" });
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(tracker.comments, []);
  });

  it("finishes a /reimplement whose run closed the PR but failed to return the Issue to Ready, and never cancels the Issue", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    codeHost.tokenLogin = OWNER;
    await codeHost.requestReimplement(PULL_REQUEST.number, OWNER, "Start over.");
    FailingOnce.setStatus(tracker);
    await assert.rejects(step.run(PULL_REQUEST.number), /Linear is down/);

    const retriggered = await step.run(PULL_REQUEST.number);

    assert.deepEqual(retriggered, { kind: "reimplemented", issue: IN_REVIEW_ISSUE });
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Ready" }]);
    assert.deepEqual(codeHost.deletedBranches, [PULL_REQUEST.branch, PULL_REQUEST.branch]);
  });

  it("finishes a /reject whose run closed the PR but failed to cancel the Issue, keeping the Owner's reason", async () => {
    const { tracker, codeHost, step } = OwnerDecisionScenarios.create();
    codeHost.tokenLogin = OWNER;
    await codeHost.requestReject(PULL_REQUEST.number, OWNER, "Not needed.");
    FailingOnce.setStatus(tracker);
    await assert.rejects(step.run(PULL_REQUEST.number), /Linear is down/);

    const retriggered = await step.run(PULL_REQUEST.number);

    assert.deepEqual(retriggered, { kind: "rejected", issue: IN_REVIEW_ISSUE });
    assert.deepEqual(codeHost.closedPullRequests, [PULL_REQUEST.number]);
    assert.deepEqual(tracker.statusChanges, [{ issueId: IN_REVIEW_ISSUE.id, status: "Canceled" }]);
    assert.match(tracker.comments.at(-1)?.body ?? "", /Not needed\./);
  });
});
