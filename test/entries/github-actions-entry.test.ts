import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { GithubActionsEntry, type GithubNativeEvent } from "../../src/entries/github-actions-entry.ts";
import type { PullRequestHead, PullRequestLookup } from "../../src/entries/github-pull-request-lookup.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

class GithubEventFixture {
  static async read(name: string, fileName: string): Promise<GithubNativeEvent> {
    const payloadText = await readFile(new URL(`../fixtures/github-events/${fileName}`, import.meta.url), "utf8");
    return { name, payload: JSON.parse(payloadText) };
  }
}

class UnusedPullRequestLookup implements PullRequestLookup {
  find(pullRequestNumber: number): Promise<PullRequestHead> {
    return Promise.reject(new Error(`looked up PR ${String(pullRequestNumber)}`));
  }
}

class RecordingPullRequestLookup implements PullRequestLookup {
  readonly lookedUpNumbers: number[] = [];

  private readonly headRepository: string | null;

  constructor(headRepository: string | null = "mohasarc/sandbox") {
    this.headRepository = headRepository;
  }

  find(pullRequestNumber: number): Promise<PullRequestHead> {
    this.lookedUpNumbers.push(pullRequestNumber);
    return Promise.resolve({ branch: "thin-factory/KUD-42", repository: this.headRepository });
  }
}

class DefaultEntry {
  static async create(): Promise<GithubActionsEntry> {
    return new GithubActionsEntry(await ConfiguredProject.validConfigOf(await ConfiguredProject.withoutConfig()), new UnusedPullRequestLookup());
  }
}

describe("GithubActionsEntry.toThinFactoryEvent for schedule", () => {
  it("names the schedule whose cron fired", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await GithubEventFixture.read("schedule", "schedule.json"));

    assert.deepEqual(event, { kind: "schedule", schedule: "triage" });
  });

  it("names the default fix schedule for its cron", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent({ name: "schedule", payload: { schedule: "30 * * * *" } });

    assert.deepEqual(event, { kind: "schedule", schedule: "fix" });
  });

  it("names a schedule the Project config adds", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("schedules: { nightly: '30 2 * * *' }\n");
    const entry = new GithubActionsEntry(await ConfiguredProject.validConfigOf(projectDirectory), new UnusedPullRequestLookup());

    const event = await entry.toThinFactoryEvent({ name: "schedule", payload: { schedule: "30 2 * * *" } });

    assert.deepEqual(event, { kind: "schedule", schedule: "nightly" });
  });

  it("converts no event for a cron no schedule names", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent({ name: "schedule", payload: { schedule: "5 4 * * *" } });

    assert.equal(event, undefined);
  });

  it("converts no event for a schedule payload without its cron", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent({ name: "schedule", payload: {} });

    assert.equal(event, undefined);
  });

  it("converts no event for a native event it doesn't support", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent({ name: "release", payload: { action: "published" } });

    assert.equal(event, undefined);
  });
});

describe("GithubActionsEntry.toThinFactoryEvent for workflow_dispatch", () => {
  it("dispatches the Step and Issue the Owner asked for", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await GithubEventFixture.read("workflow_dispatch", "workflow-dispatch.json"));

    assert.deepEqual(event, { kind: "dispatch", step: "build", issue: "KUD-7" });
  });

  it("dispatches the Step without an Issue when the issue input is empty", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent({ name: "workflow_dispatch", payload: { inputs: { step: "triage", issue: "" } } });

    assert.deepEqual(event, { kind: "dispatch", step: "triage" });
  });

  it("dispatches a build with the build_strategy of the run that started it", async () => {
    const entry = await DefaultEntry.create();

    const startedEvent = await entry.toThinFactoryEvent({ name: "workflow_dispatch", payload: { inputs: { step: "build", issue: "", build_strategy: "continuous" } } });
    const ownerEvent = await entry.toThinFactoryEvent({ name: "workflow_dispatch", payload: { inputs: { step: "build", issue: "", build_strategy: "" } } });

    assert.deepEqual(startedEvent, { kind: "dispatch", step: "build", buildStrategy: "continuous" });
    assert.deepEqual(ownerEvent, { kind: "dispatch", step: "build" });
  });

  it("converts no event for a Step that doesn't exist", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent({ name: "workflow_dispatch", payload: { inputs: { step: "deploy" } } });

    assert.equal(event, undefined);
  });
});

interface PullRequestEventChanges {
  readonly action: string;
  readonly merged?: boolean;
  readonly sender?: string;
  readonly headRepository?: { readonly full_name: string } | null;
}

class PullRequestEventFixture {
  static async with(changes: PullRequestEventChanges): Promise<GithubNativeEvent> {
    const opened = await GithubEventFixture.read("pull_request", "pull-request.json");
    const payload = opened.payload as { readonly pull_request: { readonly head: { readonly repo: object | null } }; readonly sender: object };
    const head = { ...payload.pull_request.head, repo: changes.headRepository === undefined ? payload.pull_request.head.repo : changes.headRepository };
    const pullRequest = { ...payload.pull_request, head, merged: changes.merged ?? false };
    const sender = changes.sender === undefined ? payload.sender : { login: changes.sender };
    return { name: "pull_request", payload: { ...payload, action: changes.action, pull_request: pullRequest, sender } };
  }
}

describe("GithubActionsEntry.toThinFactoryEvent for pull_request", () => {
  it("converts an opened PR to pr.opened with its branch, author and actor", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await GithubEventFixture.read("pull_request", "pull-request.json"));

    assert.deepEqual(event, { kind: "pr.opened", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" }, actor: "thin-factory-builder" });
  });

  it("converts a reopened PR and a pushed PR to pr.opened, so the Gate runs again without CI", async () => {
    const entry = await DefaultEntry.create();

    const reopened = await entry.toThinFactoryEvent(await PullRequestEventFixture.with({ action: "reopened", sender: "mohasarc" }));
    const pushed = await entry.toThinFactoryEvent(await PullRequestEventFixture.with({ action: "synchronize" }));

    assert.deepEqual(reopened, { kind: "pr.opened", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" }, actor: "mohasarc" });
    assert.deepEqual(pushed, { kind: "pr.opened", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" }, actor: "thin-factory-builder" });
  });

  it("converts a merged PR to pr.merged with its number, branch and author", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await PullRequestEventFixture.with({ action: "closed", merged: true, sender: "mohasarc" }));

    assert.deepEqual(event, { kind: "pr.merged", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" } });
  });

  it("converts a PR closed without merging to pr.closed with its number and who closed it", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await PullRequestEventFixture.with({ action: "closed", sender: "mohasarc" }));

    assert.deepEqual(event, { kind: "pr.closed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" });
  });

  it("converts no event for a PR action the Router has no kind for", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await PullRequestEventFixture.with({ action: "labeled" }));

    assert.equal(event, undefined);
  });

  it("converts no event for a PR from a fork, even on a thin-factory/* branch", async () => {
    const entry = await DefaultEntry.create();

    const opened = await entry.toThinFactoryEvent(await PullRequestEventFixture.with({ action: "opened", headRepository: { full_name: "outsider/sandbox" } }));
    const closed = await entry.toThinFactoryEvent(await PullRequestEventFixture.with({ action: "closed", headRepository: { full_name: "outsider/sandbox" } }));

    assert.equal(opened, undefined);
    assert.equal(closed, undefined);
  });

  it("converts no event for a PR whose fork was deleted", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await PullRequestEventFixture.with({ action: "synchronize", headRepository: null }));

    assert.equal(event, undefined);
  });
});

describe("GithubActionsEntry.toThinFactoryEvent for pull_request_review", () => {
  it("converts a submitted review to pr.review with its PR number, branch, reviewer and state", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await GithubEventFixture.read("pull_request_review", "pull-request-review.json"));

    assert.deepEqual(event, { kind: "pr.review", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc", state: "changes_requested" });
  });

  it("converts no event for a dismissed review", async () => {
    const entry = await DefaultEntry.create();
    const submitted = await GithubEventFixture.read("pull_request_review", "pull-request-review.json");

    const event = await entry.toThinFactoryEvent({ ...submitted, payload: { ...(submitted.payload as object), action: "dismissed" } });

    assert.equal(event, undefined);
  });

  it("converts no event for a review on a PR from a fork, even on a thin-factory/* branch", async () => {
    const entry = await DefaultEntry.create();
    const submitted = await GithubEventFixture.read("pull_request_review", "pull-request-review.json");
    const payload = submitted.payload as { readonly pull_request: { readonly head: object } };
    const forkHead = { ...payload.pull_request.head, repo: { full_name: "outsider/sandbox" } };

    const event = await entry.toThinFactoryEvent({ ...submitted, payload: { ...payload, pull_request: { ...payload.pull_request, head: forkHead } } });

    assert.equal(event, undefined);
  });
});

class IssueCommentEventFixture {
  static async with(changes: { readonly action?: string; readonly onPullRequest: boolean }): Promise<GithubNativeEvent> {
    const created = await GithubEventFixture.read("issue_comment", "issue-comment.json");
    const payload = created.payload as { readonly action: string; readonly issue: { readonly pull_request?: object } };
    const { pull_request: pullRequest, ...issueWithoutPullRequest } = payload.issue;
    const issue = changes.onPullRequest ? { ...issueWithoutPullRequest, pull_request: pullRequest } : issueWithoutPullRequest;
    return { name: "issue_comment", payload: { ...payload, action: changes.action ?? payload.action, issue } };
  }
}

describe("GithubActionsEntry.toThinFactoryEvent for issue_comment", () => {
  it("converts a comment on a PR to pr.comment with its number, the branch it looks up once and the commenter", async () => {
    const pullRequestLookup = new RecordingPullRequestLookup();
    const entry = new GithubActionsEntry(await ConfiguredProject.validConfigOf(await ConfiguredProject.withoutConfig()), pullRequestLookup);

    const event = await entry.toThinFactoryEvent(await GithubEventFixture.read("issue_comment", "issue-comment.json"));

    assert.deepEqual(event, { kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" });
    assert.deepEqual(pullRequestLookup.lookedUpNumbers, [57]);
  });

  it("converts no event, and looks nothing up, for a comment on an Issue that isn't a PR", async () => {
    const pullRequestLookup = new RecordingPullRequestLookup();
    const entry = new GithubActionsEntry(await ConfiguredProject.validConfigOf(await ConfiguredProject.withoutConfig()), pullRequestLookup);

    const event = await entry.toThinFactoryEvent(await IssueCommentEventFixture.with({ onPullRequest: false }));

    assert.equal(event, undefined);
    assert.deepEqual(pullRequestLookup.lookedUpNumbers, []);
  });

  it("converts no event for a comment on a PR from a fork, even on a thin-factory/* branch", async () => {
    const forkEntry = new GithubActionsEntry(await ConfiguredProject.validConfigOf(await ConfiguredProject.withoutConfig()), new RecordingPullRequestLookup("outsider/sandbox"));
    const deletedForkEntry = new GithubActionsEntry(await ConfiguredProject.validConfigOf(await ConfiguredProject.withoutConfig()), new RecordingPullRequestLookup(null));
    const comment = await GithubEventFixture.read("issue_comment", "issue-comment.json");

    const onFork = await forkEntry.toThinFactoryEvent(comment);
    const onDeletedFork = await deletedForkEntry.toThinFactoryEvent(comment);

    assert.equal(onFork, undefined);
    assert.equal(onDeletedFork, undefined);
  });

  it("converts no event for an edited comment", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await IssueCommentEventFixture.with({ action: "edited", onPullRequest: true }));

    assert.equal(event, undefined);
  });
});

interface WorkflowRunEventChanges {
  readonly action?: string;
  readonly conclusion?: string | null;
  readonly pullRequests?: readonly object[];
  readonly headRepository?: { readonly full_name: string };
}

class WorkflowRunEventFixture {
  static async with(changes: WorkflowRunEventChanges): Promise<GithubNativeEvent> {
    const completed = await GithubEventFixture.read("workflow_run", "workflow-run.json");
    const payload = completed.payload as {
      readonly action: string;
      readonly workflow_run: { readonly conclusion: string | null; readonly pull_requests: readonly object[]; readonly head_repository: object };
    };
    const workflowRun = {
      ...payload.workflow_run,
      conclusion: changes.conclusion === undefined ? payload.workflow_run.conclusion : changes.conclusion,
      pull_requests: changes.pullRequests ?? payload.workflow_run.pull_requests,
      head_repository: changes.headRepository ?? payload.workflow_run.head_repository,
    };
    return { name: "workflow_run", payload: { ...payload, action: changes.action ?? payload.action, workflow_run: workflowRun } };
  }
}

describe("GithubActionsEntry.toThinFactoryEvent for workflow_run", () => {
  it("converts a completed CI run on a PR head to checks.completed with the PR branch and conclusion", async () => {
    const entry = await DefaultEntry.create();

    const succeeded = await entry.toThinFactoryEvent(await GithubEventFixture.read("workflow_run", "workflow-run.json"));
    const failed = await entry.toThinFactoryEvent(await WorkflowRunEventFixture.with({ conclusion: "failure" }));

    assert.deepEqual(succeeded, { kind: "checks.completed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, conclusion: "success" });
    assert.deepEqual(failed, { kind: "checks.completed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, conclusion: "failure" });
  });

  it("converts no event for a cancelled CI run", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await WorkflowRunEventFixture.with({ conclusion: "cancelled" }));

    assert.equal(event, undefined);
  });

  it("converts no event for a CI run on no PR head", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await WorkflowRunEventFixture.with({ pullRequests: [] }));

    assert.equal(event, undefined);
  });

  it("converts no event for a CI run on a head from a fork, even one that lists a thin-factory/* PR", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await WorkflowRunEventFixture.with({ headRepository: { full_name: "outsider/sandbox" } }));

    assert.equal(event, undefined);
  });

  it("converts no event for a CI run that has only been requested", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await WorkflowRunEventFixture.with({ action: "requested", conclusion: null }));

    assert.equal(event, undefined);
  });
});

describe("GithubActionsEntry.toThinFactoryEvent for push", () => {
  it("converts a push to the default branch to main.moved", async () => {
    const entry = await DefaultEntry.create();

    const event = await entry.toThinFactoryEvent(await GithubEventFixture.read("push", "push.json"));

    assert.deepEqual(event, { kind: "main.moved" });
  });

  it("converts no event for a push to another branch", async () => {
    const entry = await DefaultEntry.create();
    const pushedToMain = await GithubEventFixture.read("push", "push.json");

    const event = await entry.toThinFactoryEvent({ ...pushedToMain, payload: { ...(pushedToMain.payload as object), ref: "refs/heads/thin-factory/KUD-42" } });

    assert.equal(event, undefined);
  });
});
