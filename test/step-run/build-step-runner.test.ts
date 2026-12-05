import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { AgentRunner } from "../../src/agent-run/agent-runner.ts";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";
import type { CapsSnapshot } from "../../src/guards/caps-guard.ts";
import type { CapsConfig } from "../../src/project-config/project-config.ts";
import { CapsSnapshotReader } from "../../src/guards/caps-snapshot-reader.ts";
import type { BuildStepName } from "../../src/routing/thin-factory-event.ts";
import { BuildStepRunner } from "../../src/step-run/build-step-runner.ts";
import { StepRunner, type StepRunContext } from "../../src/step-run/step-runner.ts";
import type { TrackerIssueClaim } from "../../src/tracker/tracker-issue-claim.ts";
import type { PickCandidate, TrackerPickReader } from "../../src/tracker/tracker-pick-reader.ts";
import type { TrackerStatusCounter } from "../../src/tracker/tracker-status-counter.ts";
import { ConfiguredProject } from "../support/configured-project.ts";
import { HarnessStub } from "../support/harness-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

const FAILING_PICK_EXIT_CODE = 4;

class UnreachableStatusCounter implements TrackerStatusCounter {
  countIssuesIn(): Promise<number> {
    return Promise.reject(new Error("the test reads caps through stubs"));
  }

  countMovesIntoSince(): Promise<number> {
    return Promise.reject(new Error("the test reads caps through stubs"));
  }
}

class StubStatusCounter implements TrackerStatusCounter {
  readonly countedStatuses: string[] = [];

  private readonly issueCounts: Readonly<Record<string, number>>;

  constructor(issueCounts: Readonly<Record<string, number>>) {
    this.issueCounts = issueCounts;
  }

  countIssuesIn(status: string): Promise<number> {
    this.countedStatuses.push(status);
    return Promise.resolve(this.issueCounts[status] ?? 0);
  }

  countMovesIntoSince(): Promise<number> {
    return Promise.reject(new Error("the test reads caps through stubs"));
  }
}

const ONE_NEEDS_FIX_ISSUE = { "Needs Fix": 1 };

class PickCandidates {
  static todo(identifier: string, changes: Partial<PickCandidate> = {}): PickCandidate {
    return { identifier, issueId: `id-${identifier}`, statusName: "Todo", labelNames: [], blockers: [], subIssueCount: 0, ...changes };
  }

  static needsFix(identifier: string): PickCandidate {
    return PickCandidates.todo(identifier, { statusName: "Needs Fix" });
  }

  static inProgress(identifier: string): PickCandidate {
    return PickCandidates.todo(identifier, { statusName: "In Progress" });
  }
}

const BELOW_EVERY_CAP: CapsSnapshot = { inProgressCount: 0, fixingCount: 0, inReviewCount: 0, buildsStartedToday: 0, fixBuildsStartedToday: 0 };

class StubCapsSnapshotReader extends CapsSnapshotReader {
  private readonly snapshots: readonly CapsSnapshot[];

  readCount = 0;

  constructor(...snapshots: readonly CapsSnapshot[]) {
    super(new UnreachableStatusCounter(), () => new Date());
    this.snapshots = snapshots;
  }

  override read(): Promise<CapsSnapshot> {
    const snapshot = this.snapshots[Math.min(this.readCount, this.snapshots.length - 1)] ?? BELOW_EVERY_CAP;
    this.readCount += 1;
    return Promise.resolve(snapshot);
  }
}

class StubPickReader implements TrackerPickReader {
  readonly readIdentifiers: (readonly string[])[] = [];

  private readonly candidates: readonly PickCandidate[];

  constructor(candidates: readonly PickCandidate[]) {
    this.candidates = candidates;
  }

  read(identifiers: readonly string[]): Promise<readonly PickCandidate[]> {
    this.readIdentifiers.push(identifiers);
    return Promise.resolve(identifiers.flatMap((identifier) => this.candidates.filter((candidate) => candidate.identifier === identifier)));
  }
}

class RecordingIssueClaim implements TrackerIssueClaim {
  readonly claims: { readonly issueId: string; readonly statusName: string; readonly afterBuildCall: boolean }[] = [];

  private readonly harnessStub: HarnessStub;

  constructor(harnessStub: HarnessStub) {
    this.harnessStub = harnessStub;
  }

  async moveTo(issueId: string, statusName: string): Promise<void> {
    const buildInput = await this.harnessStub.recordedBuildInput();
    this.claims.push({ issueId, statusName, afterBuildCall: buildInput !== undefined });
  }
}

class FailingIssueClaim implements TrackerIssueClaim {
  readonly movedIssueIds: string[] = [];

  private readonly failingIssueId: string | undefined;

  constructor(failingIssueId?: string) {
    this.failingIssueId = failingIssueId;
  }

  moveTo(issueId: string, statusName: string): Promise<void> {
    const failsThisIssue = this.failingIssueId === undefined || this.failingIssueId === issueId;
    if (failsThisIssue) return Promise.reject(new Error(`Linear did not move Issue ${issueId} to ${statusName}`));
    this.movedIssueIds.push(issueId);
    return Promise.resolve();
  }
}

class BuildRun {
  static async context(harnessStub: HarnessStub): Promise<StepRunContext> {
    const projectDirectory = await ConfiguredProject.withoutConfig();
    return {
      event: { kind: "schedule", schedule: "build" },
      projectDirectory,
      thinFactoryDirectory: THIN_FACTORY_DIRECTORY,
      environment: { PATH: harnessStub.searchPath() },
      config: await ConfiguredProject.validConfigOf(projectDirectory),
    };
  }

  static withCaps(context: StepRunContext, caps: Partial<CapsConfig>): StepRunContext {
    return { ...context, config: { ...context.config, caps: { ...context.config.caps, ...caps } } };
  }

  static async dispatchedContext(harnessStub: HarnessStub, step: BuildStepName, issue: string): Promise<StepRunContext> {
    return { ...(await BuildRun.context(harnessStub)), event: { kind: "dispatch", step, issue } };
  }

  static runnerOf(
    pickReader: TrackerPickReader,
    issueClaim: TrackerIssueClaim,
    trackerReaders: { readonly capsSnapshotReader?: CapsSnapshotReader; readonly statusCounter?: TrackerStatusCounter } = {},
  ): BuildStepRunner {
    const { capsSnapshotReader = new StubCapsSnapshotReader(BELOW_EVERY_CAP), statusCounter = new StubStatusCounter(ONE_NEEDS_FIX_ISSUE) } = trackerReaders;
    return new BuildStepRunner({ stepRunner: new StepRunner(new AgentRunner(new ProcessRunner())), capsSnapshotReader, statusCounter, pickReader, issueClaim });
  }
}

describe("BuildStepRunner.run for the build Step", () => {
  it("runs the pick call, then the pick guard, then the claim, then the build call for the claimed Issue", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-3", "KUD-5"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-3", { labelNames: ["owner-held"] }), PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-5", agentOutcome: { kind: "succeeded" } });
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick\n- picks from: Todo$/m);
    assert.deepEqual(pickReader.readIdentifiers, [["KUD-3", "KUD-5"]]);
    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-5", statusName: "In Progress", afterBuildCall: false }]);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: KUD-5$/m);
  });

  it("claims the Todo Issue into In Progress past a Needs Fix one ranked first", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7", "KUD-5"] });
    const pickReader = new StubPickReader([PickCandidates.needsFix("KUD-7"), PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-5", statusName: "In Progress", afterBuildCall: false }]);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^- claimed Issue: KUD-5$/m);
  });

  it("idles without claiming or building when no picked Issue is eligible, naming each rejection", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-3", "KUD-4"] });
    const pickReader = new StubPickReader([
      PickCandidates.todo("KUD-3", { labelNames: ["owner-held"] }),
      PickCandidates.todo("KUD-4", { blockers: [{ identifier: "KUD-2", finished: false }] }),
    ]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "no eligible pick (KUD-3 held, KUD-4 blocked by KUD-2)" });
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles without claiming or building when the agent picks nothing", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(new StubPickReader([]), issueClaim).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "nothing picked" });
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("fails without reading, claiming or building when the pick call fails", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"], pickExitCode: FAILING_PICK_EXIT_CODE });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(outcome, { kind: "pick-failed", agentOutcome: { kind: "failed", exitCode: FAILING_PICK_EXIT_CODE } });
    assert.deepEqual(pickReader.readIdentifiers, []);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles before the pick call at max_in_review, without any agent call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader({ ...BELOW_EVERY_CAP, inReviewCount: 3 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim, { capsSnapshotReader }).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "max_in_review reached (3/3)" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles after the pick call at max_building, counting In Progress once the agent returned orphans, without claiming or building", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader(BELOW_EVERY_CAP, { ...BELOW_EVERY_CAP, inProgressCount: 1 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim, { capsSnapshotReader }).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "max_building reached (1/1)" });
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick$/m);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("fails without the build call when the claim fails", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-5")]);

    const run = BuildRun.runnerOf(pickReader, new FailingIssueClaim()).run(await BuildRun.context(harnessStub), "build", "built-here");

    await assert.rejects(run, /did not move Issue id-KUD-5 to In Progress/);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("runs the pick call without counting Needs Fix", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const statusCounter = new StubStatusCounter({});

    const outcome = await BuildRun.runnerOf(new StubPickReader([]), new RecordingIssueClaim(harnessStub), { statusCounter }).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "nothing picked" });
    assert.deepEqual(statusCounter.countedStatuses, []);
  });

  it("names picked identifiers Linear doesn't return for the team when it idles", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["kud-5", "KUD-3", "OPS-7"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-3", { labelNames: ["owner-held"] })]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.context(harnessStub), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "no eligible pick (kud-5 not found in the team, KUD-3 held, OPS-7 not found in the team)" });
  });
});

describe("BuildStepRunner.run for a build pick run the continuous build_strategy started", () => {
  const startedBetweenTicks = { kind: "dispatch", step: "build", buildStrategy: "continuous" } as const;

  it("idles without any agent call or tracker read when the config now says scheduled", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const capsSnapshotReader = new StubCapsSnapshotReader(BELOW_EVERY_CAP);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const context = { ...(await BuildRun.context(harnessStub)), event: startedBetweenTicks };

    const outcome = await BuildRun.runnerOf(new StubPickReader([PickCandidates.todo("KUD-5")]), issueClaim, { capsSnapshotReader }).run(context, "build", "started-separately");

    assert.deepEqual(outcome, { kind: "idle", reason: "build_strategy is scheduled" });
    assert.equal(capsSnapshotReader.readCount, 0);
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
  });

  it("claims as usual when the config still says continuous", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const context = await BuildRun.context(harnessStub);
    const continuousContext = { ...context, event: startedBetweenTicks, config: { ...context.config, buildStrategy: "continuous" as const } };

    const outcome = await BuildRun.runnerOf(new StubPickReader([PickCandidates.todo("KUD-5")]), issueClaim).run(continuousContext, "build", "started-separately");

    assert.deepEqual(outcome, { kind: "claimed", identifiers: ["KUD-5"] });
  });
});

describe("BuildStepRunner.run for the build Step when claimed Builds start separately", () => {
  it("claims one eligible pick per free Build slot into In Progress, in pick order, without a build call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2", "KUD-3"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-1"), PickCandidates.todo("KUD-2"), PickCandidates.todo("KUD-3")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const context = BuildRun.withCaps(await BuildRun.context(harnessStub), { maxBuilding: 2 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(context, "build", "started-separately");

    assert.deepEqual(outcome, { kind: "claimed", identifiers: ["KUD-1", "KUD-2"] });
    assert.deepEqual(issueClaim.claims, [
      { issueId: "id-KUD-1", statusName: "In Progress", afterBuildCall: false },
      { issueId: "id-KUD-2", statusName: "In Progress", afterBuildCall: false },
    ]);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("claims one Issue with one free Build slot", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-1"), PickCandidates.todo("KUD-2")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.context(harnessStub), "build", "started-separately");

    assert.deepEqual(outcome, { kind: "claimed", identifiers: ["KUD-1"] });
    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-1", statusName: "In Progress", afterBuildCall: false }]);
  });

  it("counts the free Build slots again after the pick call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2", "KUD-3"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-1"), PickCandidates.todo("KUD-2"), PickCandidates.todo("KUD-3")]);
    const capsSnapshotReader = new StubCapsSnapshotReader(BELOW_EVERY_CAP, { ...BELOW_EVERY_CAP, inProgressCount: 1 });
    const context = BuildRun.withCaps(await BuildRun.context(harnessStub), { maxBuilding: 3 });

    const outcome = await BuildRun.runnerOf(pickReader, new RecordingIssueClaim(harnessStub), { capsSnapshotReader }).run(context, "build", "started-separately");

    assert.deepEqual(outcome, { kind: "claimed", identifiers: ["KUD-1", "KUD-2"] });
  });

  it("leaves unclaimed a pick blocked by one it claims", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-1"), PickCandidates.todo("KUD-2", { blockers: [{ identifier: "KUD-1", finished: false }] })]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const context = BuildRun.withCaps(await BuildRun.context(harnessStub), { maxBuilding: 2 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(context, "build", "started-separately");

    assert.deepEqual(outcome, { kind: "claimed", identifiers: ["KUD-1"] });
    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-1", statusName: "In Progress", afterBuildCall: false }]);
  });

  it("claims the picks before a failed claim, reporting them and the one it failed to claim, without a build call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2", "KUD-3"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-1"), PickCandidates.todo("KUD-2"), PickCandidates.todo("KUD-3")]);
    const issueClaim = new FailingIssueClaim("id-KUD-2");
    const context = BuildRun.withCaps(await BuildRun.context(harnessStub), { maxBuilding: 3 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(context, "build", "started-separately");

    assert.deepEqual(outcome, { kind: "claim-failed", claimedIdentifiers: ["KUD-1"], failedIdentifier: "KUD-2", reason: "Linear did not move Issue id-KUD-2 to In Progress" });
    assert.deepEqual(issueClaim.movedIssueIds, ["id-KUD-1"]);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("claims and builds only the first eligible pick when claimed Builds are built here, whatever the free slots", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-1"), PickCandidates.todo("KUD-2")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const context = BuildRun.withCaps(await BuildRun.context(harnessStub), { maxBuilding: 2 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(context, "build", "built-here");

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-1", agentOutcome: { kind: "succeeded" } });
    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-1", statusName: "In Progress", afterBuildCall: false }]);
  });

  it("claims and builds one Issue for the fix Step, whose Builds run one at a time", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7", "KUD-8"] });
    const pickReader = new StubPickReader([PickCandidates.needsFix("KUD-7"), PickCandidates.needsFix("KUD-8")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const context = BuildRun.withCaps(await BuildRun.context(harnessStub), { maxFixing: 2 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(context, "fix", "started-separately");

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-7", agentOutcome: { kind: "succeeded" } });
    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-7", statusName: "Fixing", afterBuildCall: false }]);
  });

  it("fails without claiming any pick when the first claim fails", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-1"), PickCandidates.todo("KUD-2")]);
    const issueClaim = new FailingIssueClaim("id-KUD-1");
    const context = BuildRun.withCaps(await BuildRun.context(harnessStub), { maxBuilding: 2 });

    const run = BuildRun.runnerOf(pickReader, issueClaim).run(context, "build", "started-separately");

    await assert.rejects(run, /did not move Issue id-KUD-1 to In Progress/);
    assert.deepEqual(issueClaim.movedIssueIds, []);
  });
});

describe("BuildStepRunner.run for the build Step dispatched with an Issue", () => {
  it("runs only the build call for the In Progress Issue, without reading caps or claiming", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const pickReader = new StubPickReader([PickCandidates.inProgress("KUD-42")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader(BELOW_EVERY_CAP);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim, { capsSnapshotReader }).run(await BuildRun.dispatchedContext(harnessStub, "build", "KUD-42"), "build", "built-here");

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-42", agentOutcome: { kind: "succeeded" } });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.equal(capsSnapshotReader.readCount, 0);
    assert.deepEqual(issueClaim.claims, []);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: KUD-42$/m);
  });

  it("claims the Todo Issue into In Progress, then runs the build call for it, without a pick call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-42")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.dispatchedContext(harnessStub, "build", "KUD-42"), "build", "built-here");

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-42", agentOutcome: { kind: "succeeded" } });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-42", statusName: "In Progress", afterBuildCall: false }]);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: KUD-42$/m);
  });

  it("idles without claiming or any agent call when the Todo Issue is held", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-42"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-42", { labelNames: ["owner-held"] })]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.dispatchedContext(harnessStub, "build", "KUD-42"), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "no eligible pick (KUD-42 held)" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles without claiming or any agent call while the Todo Issue's Blocker is open", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-42"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-42", { blockers: [{ identifier: "KUD-41", finished: false }] })]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.dispatchedContext(harnessStub, "build", "KUD-42"), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "no eligible pick (KUD-42 blocked by KUD-41)" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
  });

  it("idles at max_building without claiming or any agent call when the Todo Issue would exceed it", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-42"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-42")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader({ ...BELOW_EVERY_CAP, inProgressCount: 1 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim, { capsSnapshotReader }).run(await BuildRun.dispatchedContext(harnessStub, "build", "KUD-42"), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "max_building reached (1/1)" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles at max_in_review without claiming or any agent call for the Todo Issue", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-42"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-42")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader({ ...BELOW_EVERY_CAP, inReviewCount: 3 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim, { capsSnapshotReader }).run(await BuildRun.dispatchedContext(harnessStub, "build", "KUD-42"), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "max_in_review reached (3/3)" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles without any agent call when the Issue is in neither Todo nor In Progress, naming its status", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-42"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-42", { statusName: "In Review" })]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.dispatchedContext(harnessStub, "build", "KUD-42"), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "KUD-42 not in Todo or In Progress (In Review)" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles without any agent call when Linear doesn't return the Issue for the team", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-42"] });
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(new StubPickReader([]), issueClaim).run(await BuildRun.dispatchedContext(harnessStub, "build", "KUD-42"), "build", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "KUD-42 not found in the team" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("leaves the fix Step dispatched with an Issue to its pick call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const pickReader = new StubPickReader([PickCandidates.needsFix("KUD-7")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(await BuildRun.dispatchedContext(harnessStub, "fix", "KUD-7"), "fix", "built-here");

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-7", agentOutcome: { kind: "succeeded" } });
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick\n- picks from: Needs Fix$/m);
  });
});

describe("BuildStepRunner.run for the fix Step", () => {
  it("runs the pick and build calls as the fix Step, claiming the first Needs Fix Issue into Fixing past a Todo one", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5", "KUD-7"] });
    const pickReader = new StubPickReader([PickCandidates.todo("KUD-5"), PickCandidates.needsFix("KUD-7")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const context = { ...(await BuildRun.context(harnessStub)), event: { kind: "dispatch", step: "fix" } as const };

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim).run(context, "fix", "built-here");

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-7", agentOutcome: { kind: "succeeded" } });
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^You are the Thin Factory's fix Step agent\./);
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick\n- picks from: Needs Fix$/m);
    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-7", statusName: "Fixing", afterBuildCall: false }]);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^You are the Thin Factory's fix Step agent\./);
  });

  it("idles before the pick call at max_fix_builds_per_day, without any agent call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const pickReader = new StubPickReader([PickCandidates.needsFix("KUD-7")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader({ ...BELOW_EVERY_CAP, fixBuildsStartedToday: 10 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim, { capsSnapshotReader }).run(await BuildRun.context(harnessStub), "fix", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "max_fix_builds_per_day reached (10/10)" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
  });

  it("runs past max_in_review, which never stops a fix Build", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const pickReader = new StubPickReader([PickCandidates.needsFix("KUD-7")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader({ ...BELOW_EVERY_CAP, inReviewCount: 3 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim, { capsSnapshotReader }).run(await BuildRun.context(harnessStub), "fix", "built-here");

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-7", agentOutcome: { kind: "succeeded" } });
  });

  it("idles before the pick call when no Issue is in Needs Fix or Fixing, without any agent call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const statusCounter = new StubStatusCounter({});

    const outcome = await BuildRun.runnerOf(new StubPickReader([]), issueClaim, { statusCounter }).run(await BuildRun.context(harnessStub), "fix", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "nothing in Needs Fix or Fixing" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
  });

  it("runs the pick call with an Issue in Fixing and none in Needs Fix, so its orphan is returned", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const capsSnapshotReader = new StubCapsSnapshotReader({ ...BELOW_EVERY_CAP, fixingCount: 1 }, BELOW_EVERY_CAP);
    const statusCounter = new StubStatusCounter({});

    const outcome = await BuildRun.runnerOf(new StubPickReader([]), new RecordingIssueClaim(harnessStub), { capsSnapshotReader, statusCounter }).run(
      await BuildRun.context(harnessStub),
      "fix",
      "built-here",
    );

    assert.deepEqual(outcome, { kind: "idle", reason: "nothing picked" });
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick\n- picks from: Needs Fix$/m);
  });

  it("idles after the pick call at max_fixing, without claiming or building", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const pickReader = new StubPickReader([PickCandidates.needsFix("KUD-7")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader(BELOW_EVERY_CAP, { ...BELOW_EVERY_CAP, fixingCount: 1 });

    const outcome = await BuildRun.runnerOf(pickReader, issueClaim, { capsSnapshotReader }).run(await BuildRun.context(harnessStub), "fix", "built-here");

    assert.deepEqual(outcome, { kind: "idle", reason: "max_fixing reached (1/1)" });
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick\n- picks from: Needs Fix$/m);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });
});
