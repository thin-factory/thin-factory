import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import type { PullRequestStatusLineWriter } from "../../src/code-host/pull-request-status-line-writer.ts";
import type { StepStarter, StepStartRequest } from "../../src/entries/step-starter.ts";
import { CapsSnapshotReader } from "../../src/guards/caps-snapshot-reader.ts";
import type { ThinFactoryEvent } from "../../src/routing/thin-factory-event.ts";
import { FixStepTrigger } from "../../src/step-run/fix-step-trigger.ts";
import type { StepRunContext } from "../../src/step-run/step-runner.ts";
import type { TrackerIssueStatusReader } from "../../src/tracker/tracker-issue-status-reader.ts";
import type { TrackerStatusCounter } from "../../src/tracker/tracker-status-counter.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

const NOW = new Date("2026-12-02T09:30:00.000Z");

const GATE_SWEEP: ThinFactoryEvent = { kind: "main.moved" };

const CHANGES_REQUESTED: ThinFactoryEvent = { kind: "pr.review", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc", state: "changes_requested" };

class StubStatusCounter implements TrackerStatusCounter {
  private readonly issueCounts: ReadonlyMap<string, number>;

  private readonly moveCounts: ReadonlyMap<string, number>;

  constructor(counts: { readonly issuesIn?: Readonly<Record<string, number>>; readonly movesInto?: Readonly<Record<string, number>> }) {
    this.issueCounts = new Map(Object.entries(counts.issuesIn ?? {}));
    this.moveCounts = new Map(Object.entries(counts.movesInto ?? {}));
  }

  countIssuesIn(status: string): Promise<number> {
    return Promise.resolve(this.issueCounts.get(status) ?? 0);
  }

  countMovesIntoSince(status: string): Promise<number> {
    return Promise.resolve(this.moveCounts.get(status) ?? 0);
  }
}

const ONE_ISSUE_IN_NEEDS_FIX = new StubStatusCounter({ issuesIn: { "Needs Fix": 1 } });

const FIX_CAP_REACHED = new StubStatusCounter({ issuesIn: { "Needs Fix": 1 }, movesInto: { Fixing: 10 } });

const WAITING_LINE = "Thin Factory · Fix Build waiting: max_fix_builds_per_day reached (10/10), resumes after 00:00 UTC";

class StubIssueStatusReader implements TrackerIssueStatusReader {
  private readonly statuses: ReadonlyMap<string, string>;

  constructor(statuses: Readonly<Record<string, string>> = {}) {
    this.statuses = new Map(Object.entries(statuses));
  }

  statusOf(identifier: string): Promise<string> {
    return Promise.resolve(this.statuses.get(identifier) ?? "Todo");
  }
}

class RecordingStepStarter implements StepStarter {
  readonly requests: StepStartRequest[] = [];

  start(requests: readonly StepStartRequest[]): Promise<void> {
    this.requests.push(...requests);
    return Promise.resolve();
  }
}

class RecordingStatusLineWriter implements PullRequestStatusLineWriter {
  readonly lines: { readonly pullRequestNumber: number; readonly text: string }[] = [];

  write(pullRequestNumber: number, text: string): Promise<void> {
    this.lines.push({ pullRequestNumber, text });
    return Promise.resolve();
  }
}

interface FixTriggerFacts {
  readonly statusCounter?: TrackerStatusCounter;
  readonly issueStatusReader?: TrackerIssueStatusReader;
  readonly stepStarter: StepStarter;
  readonly statusLineWriter?: PullRequestStatusLineWriter;
}

class FixTrigger {
  static of(facts: FixTriggerFacts): FixStepTrigger {
    const statusCounter = facts.statusCounter ?? ONE_ISSUE_IN_NEEDS_FIX;
    return new FixStepTrigger({
      capsSnapshotReader: new CapsSnapshotReader(statusCounter, () => NOW),
      statusCounter,
      issueStatusReader: facts.issueStatusReader ?? new StubIssueStatusReader(),
      stepStarter: facts.stepStarter,
      statusLineWriter: facts.statusLineWriter,
    });
  }

  static async context(event: ThinFactoryEvent, configText = ""): Promise<StepRunContext> {
    const projectDirectory = await ConfiguredProject.withConfig(configText);
    return { event, projectDirectory, thinFactoryDirectory: THIN_FACTORY_DIRECTORY, environment: {}, config: await ConfiguredProject.validConfigOf(projectDirectory) };
  }
}

describe("FixStepTrigger.trigger", () => {
  it("decides no fix is due and starts nothing when no Issue is in Needs Fix", async () => {
    const stepStarter = new RecordingStepStarter();
    const issueStatusReader = new StubIssueStatusReader({ "KUD-42": "In Review" });

    const decision = await FixTrigger.of({ statusCounter: new StubStatusCounter({}), issueStatusReader, stepStarter }).trigger(await FixTrigger.context(CHANGES_REQUESTED));

    assert.deepEqual(decision, { kind: "none-due" });
    assert.deepEqual(stepStarter.requests, []);
  });

  it("decides automatic fixes are off and starts nothing when max_fix_builds_per_day is 0", async () => {
    const stepStarter = new RecordingStepStarter();

    const decision = await FixTrigger.of({ stepStarter }).trigger(await FixTrigger.context(GATE_SWEEP, "caps: { max_fix_builds_per_day: 0 }\n"));

    assert.deepEqual(decision, { kind: "off" });
    assert.deepEqual(stepStarter.requests, []);
  });

  it("decides the fix waits and starts nothing once max_fix_builds_per_day fixes started today", async () => {
    const stepStarter = new RecordingStepStarter();
    const statusCounter = new StubStatusCounter({ issuesIn: { "Needs Fix": 1 }, movesInto: { Fixing: 10 } });

    const decision = await FixTrigger.of({ statusCounter, stepStarter }).trigger(await FixTrigger.context(CHANGES_REQUESTED));

    assert.deepEqual(decision, { kind: "waiting", reason: "max_fix_builds_per_day reached (10/10)" });
    assert.deepEqual(stepStarter.requests, []);
  });

  it("starts the fix Step once, naming the event PR's Issue when it is in Needs Fix", async () => {
    const stepStarter = new RecordingStepStarter();
    const issueStatusReader = new StubIssueStatusReader({ "KUD-42": "Needs Fix" });

    const decision = await FixTrigger.of({ issueStatusReader, stepStarter }).trigger(await FixTrigger.context(CHANGES_REQUESTED));

    assert.deepEqual(decision, { kind: "start", issue: "KUD-42" });
    assert.deepEqual(stepStarter.requests, [{ step: "fix", issue: "KUD-42" }]);
  });

  it("starts the fix Step without an Issue for an event with no PR, as a Gate sweep", async () => {
    const stepStarter = new RecordingStepStarter();

    const decision = await FixTrigger.of({ stepStarter }).trigger(await FixTrigger.context(GATE_SWEEP));

    assert.deepEqual(decision, { kind: "start" });
    assert.deepEqual(stepStarter.requests, [{ step: "fix" }]);
  });

  it("starts the fix Step without an Issue when the event PR's Issue is not in Needs Fix", async () => {
    const stepStarter = new RecordingStepStarter();
    const issueStatusReader = new StubIssueStatusReader({ "KUD-42": "In Review" });

    const decision = await FixTrigger.of({ issueStatusReader, stepStarter }).trigger(await FixTrigger.context(CHANGES_REQUESTED));

    assert.deepEqual(decision, { kind: "start" });
    assert.deepEqual(stepStarter.requests, [{ step: "fix" }]);
  });
});

describe("FixStepTrigger.trigger, writing the waiting Status Line", () => {
  const issueInNeedsFix = new StubIssueStatusReader({ "KUD-42": "Needs Fix" });

  it("writes the waiting line once on the event PR when its Issue waits in Needs Fix", async () => {
    const statusLineWriter = new RecordingStatusLineWriter();

    const decision = await FixTrigger.of({ statusCounter: FIX_CAP_REACHED, issueStatusReader: issueInNeedsFix, stepStarter: new RecordingStepStarter(), statusLineWriter }).trigger(
      await FixTrigger.context(CHANGES_REQUESTED),
    );

    assert.deepEqual(decision, { kind: "waiting", reason: "max_fix_builds_per_day reached (10/10)", waitingIssue: { identifier: "KUD-42", pullRequestNumber: 57 } });
    assert.deepEqual(statusLineWriter.lines, [{ pullRequestNumber: 57, text: WAITING_LINE }]);
  });

  it("writes no waiting line when status_lines is off", async () => {
    const statusLineWriter = new RecordingStatusLineWriter();

    await FixTrigger.of({ statusCounter: FIX_CAP_REACHED, issueStatusReader: issueInNeedsFix, stepStarter: new RecordingStepStarter(), statusLineWriter }).trigger(
      await FixTrigger.context(CHANGES_REQUESTED, "status_lines: false\n"),
    );

    assert.deepEqual(statusLineWriter.lines, []);
  });

  it("writes no waiting line for an event with no PR, as a Gate sweep, or a PR whose Issue is not in Needs Fix", async () => {
    const statusLineWriter = new RecordingStatusLineWriter();
    const issueInReview = new StubIssueStatusReader({ "KUD-42": "In Review" });

    await FixTrigger.of({ statusCounter: FIX_CAP_REACHED, issueStatusReader: issueInNeedsFix, stepStarter: new RecordingStepStarter(), statusLineWriter }).trigger(await FixTrigger.context(GATE_SWEEP));
    await FixTrigger.of({ statusCounter: FIX_CAP_REACHED, issueStatusReader: issueInReview, stepStarter: new RecordingStepStarter(), statusLineWriter }).trigger(await FixTrigger.context(CHANGES_REQUESTED));

    assert.deepEqual(statusLineWriter.lines, []);
  });

  it("writes no waiting line when the fix starts, automatic fixes are off or none is due", async () => {
    const statusLineWriter = new RecordingStatusLineWriter();
    const stepStarter = new RecordingStepStarter();

    await FixTrigger.of({ issueStatusReader: issueInNeedsFix, stepStarter, statusLineWriter }).trigger(await FixTrigger.context(CHANGES_REQUESTED));
    await FixTrigger.of({ issueStatusReader: issueInNeedsFix, stepStarter, statusLineWriter }).trigger(await FixTrigger.context(CHANGES_REQUESTED, "caps: { max_fix_builds_per_day: 0 }\n"));
    await FixTrigger.of({ statusCounter: new StubStatusCounter({}), issueStatusReader: issueInNeedsFix, stepStarter, statusLineWriter }).trigger(await FixTrigger.context(CHANGES_REQUESTED));

    assert.deepEqual(statusLineWriter.lines, []);
  });
});
