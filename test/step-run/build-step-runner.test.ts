import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { AgentRunner } from "../../src/agent-run/agent-runner.ts";
import { ProcessRunner } from "../../src/agent-run/process-runner.ts";
import type { CapsSnapshot } from "../../src/guards/caps-guard.ts";
import { LinearCapsSnapshotReader } from "../../src/guards/linear-caps-snapshot-reader.ts";
import { BuildStepRunner } from "../../src/step-run/build-step-runner.ts";
import { StepRunner, type StepRunContext } from "../../src/step-run/step-runner.ts";
import { LinearGuardClient } from "../../src/tracker/linear/linear-guard-client.ts";
import { LinearIssueClaim } from "../../src/tracker/linear/linear-issue-claim.ts";
import { LinearPickSnapshotReader } from "../../src/tracker/linear/linear-pick-snapshot-reader.ts";
import type { PickCandidate } from "../../src/tracker/tracker-pick-reader.ts";
import { ConfiguredProject } from "../support/configured-project.ts";
import { HarnessStub } from "../support/harness-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

const FAILING_PICK_EXIT_CODE = 4;

const UNREACHABLE_LINEAR_CLIENT = new LinearGuardClient({
  apiKey: "unused",
  fetchImplementation: () => Promise.reject(new Error("the test reads Linear through stubs")),
  thinFactoryDirectory: THIN_FACTORY_DIRECTORY,
});

class PickCandidates {
  static todo(identifier: string, changes: Partial<PickCandidate> = {}): PickCandidate {
    return { identifier, issueId: `id-${identifier}`, statusName: "Todo", labelNames: [], blockers: [], subIssueCount: 0, ...changes };
  }

  static needsFix(identifier: string): PickCandidate {
    return PickCandidates.todo(identifier, { statusName: "Needs Fix" });
  }
}

const BELOW_EVERY_CAP: CapsSnapshot = { buildingCount: 0, inReviewCount: 0, buildsStartedToday: 0 };

class StubCapsSnapshotReader extends LinearCapsSnapshotReader {
  private readonly snapshots: readonly CapsSnapshot[];

  private readCount = 0;

  constructor(...snapshots: readonly CapsSnapshot[]) {
    super({ client: UNREACHABLE_LINEAR_CLIENT, team: "KUD", now: () => new Date() });
    this.snapshots = snapshots;
  }

  override read(): Promise<CapsSnapshot> {
    const snapshot = this.snapshots[Math.min(this.readCount, this.snapshots.length - 1)] ?? BELOW_EVERY_CAP;
    this.readCount += 1;
    return Promise.resolve(snapshot);
  }
}

class StubPickSnapshotReader extends LinearPickSnapshotReader {
  readonly readIdentifiers: (readonly string[])[] = [];

  private readonly candidates: readonly PickCandidate[];

  constructor(candidates: readonly PickCandidate[]) {
    super(UNREACHABLE_LINEAR_CLIENT, "KUD");
    this.candidates = candidates;
  }

  override read(identifiers: readonly string[]): Promise<readonly PickCandidate[]> {
    this.readIdentifiers.push(identifiers);
    return Promise.resolve(identifiers.flatMap((identifier) => this.candidates.filter((candidate) => candidate.identifier === identifier)));
  }
}

class RecordingIssueClaim extends LinearIssueClaim {
  readonly claims: { readonly issueId: string; readonly statusName: string; readonly afterBuildCall: boolean }[] = [];

  private readonly harnessStub: HarnessStub;

  constructor(harnessStub: HarnessStub) {
    super(UNREACHABLE_LINEAR_CLIENT, "KUD");
    this.harnessStub = harnessStub;
  }

  override async moveTo(issueId: string, statusName: string): Promise<void> {
    const buildInput = await this.harnessStub.recordedBuildInput();
    this.claims.push({ issueId, statusName, afterBuildCall: buildInput !== undefined });
  }
}

class FailingIssueClaim extends LinearIssueClaim {
  constructor() {
    super(UNREACHABLE_LINEAR_CLIENT, "KUD");
  }

  override moveTo(issueId: string, statusName: string): Promise<void> {
    return Promise.reject(new Error(`Linear did not move Issue ${issueId} to ${statusName}`));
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

  static runnerOf(
    pickSnapshotReader: LinearPickSnapshotReader,
    issueClaim: LinearIssueClaim,
    capsSnapshotReader: LinearCapsSnapshotReader = new StubCapsSnapshotReader(BELOW_EVERY_CAP),
  ): BuildStepRunner {
    return new BuildStepRunner({ stepRunner: new StepRunner(new AgentRunner(new ProcessRunner())), capsSnapshotReader, pickReader: pickSnapshotReader, issueClaim });
  }
}

describe("BuildStepRunner.run", () => {
  it("runs the pick call, then the pick guard, then the claim, then the build call for the claimed Issue", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-3", "KUD-5"] });
    const pickSnapshotReader = new StubPickSnapshotReader([PickCandidates.todo("KUD-3", { labelNames: ["owner-held"] }), PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickSnapshotReader, issueClaim).run(await BuildRun.context(harnessStub));

    assert.deepEqual(outcome, { kind: "built", identifier: "KUD-5", agentOutcome: { kind: "succeeded" } });
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick$/m);
    assert.deepEqual(pickSnapshotReader.readIdentifiers, [["KUD-3", "KUD-5"]]);
    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-5", statusName: "In Progress", afterBuildCall: false }]);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: KUD-5$/m);
  });

  it("claims a picked Needs Fix Issue into Fixing before the build call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const pickSnapshotReader = new StubPickSnapshotReader([PickCandidates.needsFix("KUD-7")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    await BuildRun.runnerOf(pickSnapshotReader, issueClaim).run(await BuildRun.context(harnessStub));

    assert.deepEqual(issueClaim.claims, [{ issueId: "id-KUD-7", statusName: "Fixing", afterBuildCall: false }]);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^- claimed Issue: KUD-7$/m);
  });

  it("idles without claiming or building when no picked Issue is eligible, naming each rejection", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-3", "KUD-4"] });
    const pickSnapshotReader = new StubPickSnapshotReader([
      PickCandidates.todo("KUD-3", { labelNames: ["owner-held"] }),
      PickCandidates.todo("KUD-4", { blockers: [{ identifier: "KUD-2", finished: false }] }),
    ]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickSnapshotReader, issueClaim).run(await BuildRun.context(harnessStub));

    assert.deepEqual(outcome, { kind: "idle", reason: "no eligible pick (KUD-3 held, KUD-4 blocked by KUD-2)" });
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles without claiming or building when the agent picks nothing", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(new StubPickSnapshotReader([]), issueClaim).run(await BuildRun.context(harnessStub));

    assert.deepEqual(outcome, { kind: "idle", reason: "nothing picked" });
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("fails without reading, claiming or building when the pick call fails", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"], pickExitCode: FAILING_PICK_EXIT_CODE });
    const pickSnapshotReader = new StubPickSnapshotReader([PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickSnapshotReader, issueClaim).run(await BuildRun.context(harnessStub));

    assert.deepEqual(outcome, { kind: "pick-failed", agentOutcome: { kind: "failed", exitCode: FAILING_PICK_EXIT_CODE } });
    assert.deepEqual(pickSnapshotReader.readIdentifiers, []);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles before the pick call at max_in_review, without any agent call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const pickSnapshotReader = new StubPickSnapshotReader([PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader({ ...BELOW_EVERY_CAP, inReviewCount: 3 });

    const outcome = await BuildRun.runnerOf(pickSnapshotReader, issueClaim, capsSnapshotReader).run(await BuildRun.context(harnessStub));

    assert.deepEqual(outcome, { kind: "idle", reason: "max_in_review reached (3/3)" });
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("idles after the pick call at max_building, counting In Progress once the agent returned orphans, without claiming or building", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const pickSnapshotReader = new StubPickSnapshotReader([PickCandidates.todo("KUD-5")]);
    const issueClaim = new RecordingIssueClaim(harnessStub);
    const capsSnapshotReader = new StubCapsSnapshotReader(BELOW_EVERY_CAP, { ...BELOW_EVERY_CAP, buildingCount: 1 });

    const outcome = await BuildRun.runnerOf(pickSnapshotReader, issueClaim, capsSnapshotReader).run(await BuildRun.context(harnessStub));

    assert.deepEqual(outcome, { kind: "idle", reason: "max_building reached (1/1)" });
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick$/m);
    assert.deepEqual(issueClaim.claims, []);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("fails without the build call when the claim fails", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const pickSnapshotReader = new StubPickSnapshotReader([PickCandidates.todo("KUD-5")]);

    const run = BuildRun.runnerOf(pickSnapshotReader, new FailingIssueClaim()).run(await BuildRun.context(harnessStub));

    await assert.rejects(run, /did not move Issue id-KUD-5 to In Progress/);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("names picked identifiers Linear doesn't return for the team when it idles", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["kud-5", "KUD-3", "OPS-7"] });
    const pickSnapshotReader = new StubPickSnapshotReader([PickCandidates.todo("KUD-3", { labelNames: ["owner-held"] })]);
    const issueClaim = new RecordingIssueClaim(harnessStub);

    const outcome = await BuildRun.runnerOf(pickSnapshotReader, issueClaim).run(await BuildRun.context(harnessStub));

    assert.deepEqual(outcome, { kind: "idle", reason: "no eligible pick (kud-5 not found in the team, KUD-3 held, OPS-7 not found in the team)" });
  });
});
