import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { BuildHandoff } from "../src/cli/build-handoff.ts";
import { DEFAULT_CAPS } from "../src/domain/caps.ts";
import { GateRounds } from "../src/domain/gate-rounds.ts";
import type { Issue } from "../src/domain/issue.ts";
import { RunComment } from "../src/domain/run-comment.ts";
import type { HarnessResult } from "../src/ports/harness.ts";
import { ProcessRunner } from "../src/process/process-runner.ts";
import { BuildAgent } from "../src/steps/build-agent.ts";
import { BuildStep, type BuildFinishOutcome, type BuildStartOutcome } from "../src/steps/build-step.ts";
import { GateStep, type GateFinishOutcome, type GateStartOutcome } from "../src/steps/gate-step.ts";
import { MainMovedStep, type MainMovedOutcome } from "../src/steps/main-moved-step.ts";
import { OwnerDecisionStep, type OwnerDecisionStepOutcome } from "../src/steps/owner-decision-step.ts";
import { ReviewabilityAgent } from "../src/steps/reviewability-agent.ts";
import { TriageAgent } from "../src/steps/triage-agent.ts";
import { TriageStep, type TriageFinishOutcome, type TriageStartOutcome } from "../src/steps/triage-step.ts";
import { FakeCodeHost } from "./fakes/fake-code-host.ts";
import { FakeHarness } from "./fakes/fake-harness.ts";
import { FakeTracker } from "./fakes/fake-tracker.ts";

const BRIEF_PATH = "decision-brief.md";
const TICK_TIMES = [
  "2026-12-02T08:00:00.000Z",
  "2026-12-02T09:00:00.000Z",
  "2026-12-02T10:00:00.000Z",
  "2026-12-02T11:00:00.000Z",
  "2026-12-02T12:00:00.000Z",
];
const NEXT_DAY_TICK_TIMES = [...TICK_TIMES, "2026-12-02T13:00:00.000Z", "2026-12-03T08:00:00.000Z"];
const REIMPLEMENT_TICK_TIMES = [...TICK_TIMES, "2026-12-02T13:00:00.000Z", "2026-12-02T14:00:00.000Z", "2026-12-03T08:00:00.000Z", "2026-12-03T09:00:00.000Z"];
const FULL_LOOP_TICK_TIMES = [
  ...["08", "09", "10", "11", "12", "13", "14", "15"].map((hour) => `2026-12-02T${hour}:00:00.000Z`),
  ...["08", "09", "10", "11", "12", "13"].map((hour) => `2026-12-03T${hour}:00:00.000Z`),
];
const REIMPLEMENT_NOTE = "Store kudos per page, not globally.";
const REJECT_REASON = "Kudos belong in the guestbook instead.";
const REVIEWABILITY_FAIL_REPORT = "The PR description has no before and after.";
const CI_FAIL_REPORT = "The CI workflow CI failed.";
const OWNER = "mohasarc";
const OWNER_PULL_REQUEST_NUMBER = 100;
const ACCEPTANCE_CRITERIA = "## Acceptance criteria\n\n- A kudos shows on the page after posting.";

class StatusHistory {
  static of(loop: MainLoop, issueId: string): string[] {
    return loop.tracker.statusChanges.filter((change) => change.issueId === issueId).map((change) => change.status);
  }

  static runRecordsOf(loop: MainLoop, issueId: string): [string, string][] {
    return loop.tracker.comments.flatMap((comment) => {
      const record = RunComment.parse(comment.body);
      if (comment.issueId !== issueId || record === undefined) return [];
      return [[record.step, record.result]];
    });
  }
}

class MainLoop {
  readonly tracker: FakeTracker;
  readonly codeHost = new FakeCodeHost();
  readonly buildHarnesses: FakeHarness[] = [];
  private readonly projectDirectory: string;
  private readonly clock: Date[];

  private constructor(issues: readonly Issue[], projectDirectory: string, tickTimes: readonly string[]) {
    this.tracker = new FakeTracker(issues);
    this.projectDirectory = projectDirectory;
    this.clock = tickTimes.map((time) => new Date(time));
  }

  static async create(issues: readonly Issue[], tickTimes: readonly string[] = TICK_TIMES): Promise<MainLoop> {
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "factory-main-loop-"));
    await writeFile(path.join(projectDirectory, BRIEF_PATH), "## Why\n\nVisitors want to say thanks.\n");
    return new MainLoop(issues, projectDirectory, tickTimes);
  }

  static readyIssue(identifier: string, rank: number): Issue {
    return { id: `id-${identifier}`, identifier, title: `Title of ${identifier}`, description: "Details.", status: "Ready", priority: "medium", rank, held: false, needsOwner: false, blockers: [] };
  }

  async triage(proposals: readonly unknown[]): Promise<TriageStartOutcome | TriageFinishOutcome> {
    const step = new TriageStep({ tracker: this.tracker, codeHost: this.codeHost }, { now: this.tick(), caps: DEFAULT_CAPS, priorities: [] });
    const startOutcome = await step.start();
    if (startOutcome.kind === "idle") return startOutcome;
    const harnessResult = { succeeded: true, output: `\`\`\`json\n${JSON.stringify(proposals)}\n\`\`\`` };
    const agent = new TriageAgent(new FakeHarness([harnessResult]), this.projectDirectory);
    return step.finish(startOutcome.startedTriage, await agent.run(startOutcome.input));
  }

  async startBuild(): Promise<BuildStartOutcome> {
    return this.buildStep().start();
  }

  async build(): Promise<BuildStartOutcome | BuildFinishOutcome> {
    const step = this.buildStep();
    const startOutcome = await step.start();
    if (startOutcome.kind === "idle") return startOutcome;
    const harness = new FakeHarness([MainLoop.pullRequestResult(startOutcome.startedBuild.issue)]);
    this.buildHarnesses.push(harness);
    const agent = new BuildAgent(harness, { projectDirectory: this.projectDirectory, checkCommands: [] });
    const report = await agent.run(startOutcome.startedBuild);
    return step.finish(startOutcome.startedBuild, report, this.projectDirectory);
  }

  async buildWithAgentJobHandingOffNothing(): Promise<BuildStartOutcome | BuildFinishOutcome> {
    const step = this.buildStep();
    const startOutcome = await step.start();
    if (startOutcome.kind === "idle") return startOutcome;
    const emptyHandoffDirectory = path.join(await mkdtemp(path.join(tmpdir(), "factory-main-loop-handoff-")), "handoff");
    const handoff = new BuildHandoff({ directory: emptyHandoffDirectory, projectDirectory: this.projectDirectory, processRunner: new ProcessRunner() });
    return step.finish(startOutcome.startedBuild, await handoff.readReport(), handoff.bundlePath);
  }

  async gate(pullRequestNumber: number, reviewabilityResult: HarnessResult): Promise<GateStartOutcome | GateFinishOutcome> {
    const step = new GateStep({ tracker: this.tracker, codeHost: this.codeHost }, { now: this.tick(), caps: DEFAULT_CAPS, ciWorkflow: "CI" });
    const startOutcome = await step.start(pullRequestNumber);
    if (startOutcome.kind !== "started") return startOutcome;
    const agent = new ReviewabilityAgent(new FakeHarness([reviewabilityResult]), { projectDirectory: this.projectDirectory, pullRequestDirectory: this.projectDirectory });
    return step.finish(startOutcome.startedGate, await agent.run(startOutcome.startedGate));
  }

  async ownerDecision(pullRequestNumber: number): Promise<OwnerDecisionStepOutcome> {
    const step = new OwnerDecisionStep({ tracker: this.tracker, codeHost: this.codeHost }, { now: this.tick(), caps: DEFAULT_CAPS, owners: [OWNER] });
    return step.run(pullRequestNumber);
  }

  async mainMoved(): Promise<MainMovedOutcome> {
    const step = new MainMovedStep({ tracker: this.tracker, codeHost: this.codeHost }, { now: this.tick(), caps: DEFAULT_CAPS });
    return step.run();
  }

  async mergeOwnerPullRequest(): Promise<void> {
    const ownerPullRequest = { number: OWNER_PULL_REQUEST_NUMBER, url: "https://code-host.test/pull/100", branch: "owner/readme", headSha: "owner-head", body: "", state: "open", fromFork: false } as const;
    this.codeHost.addPullRequest(ownerPullRequest);
    await this.codeHost.mergePullRequest(ownerPullRequest.number, ownerPullRequest.headSha);
  }

  passChecksOf(issue: Issue): void {
    this.codeHost.setChecks(`head-of-factory/${issue.identifier}`, { state: "passed", summary: "All 1 checks passed." });
  }

  async passChecksOfHead(pullRequestNumber: number): Promise<void> {
    const { headSha } = await this.codeHost.readPullRequest(pullRequestNumber);
    this.codeHost.setChecks(headSha, { state: "passed", summary: "All 1 checks passed." });
  }

  async failChecksOfHead(pullRequestNumber: number): Promise<void> {
    const { headSha } = await this.codeHost.readPullRequest(pullRequestNumber);
    this.codeHost.setChecks(headSha, { state: "failed", summary: CI_FAIL_REPORT });
  }

  static reviewabilityPass(): HarnessResult {
    return { succeeded: true, output: `\`\`\`json\n${JSON.stringify({ verdict: "pass" })}\n\`\`\`` };
  }

  static reviewabilityFail(): HarnessResult {
    const result = { verdict: "fail", report: REVIEWABILITY_FAIL_REPORT };
    return { succeeded: true, output: `\`\`\`json\n${JSON.stringify(result)}\n\`\`\`` };
  }

  private buildStep(): BuildStep {
    return new BuildStep({ tracker: this.tracker, codeHost: this.codeHost }, { now: this.tick(), caps: DEFAULT_CAPS });
  }

  private tick(): () => Date {
    const now = this.clock.shift();
    if (now === undefined) throw new Error("MainLoop has no tick time left");
    return () => now;
  }

  private static pullRequestResult(issue: Issue): HarnessResult {
    const buildResult = { kind: "pull-request", branch: `factory/${issue.identifier}`, title: issue.title, briefPath: BRIEF_PATH };
    return { succeeded: true, output: `\`\`\`json\n${JSON.stringify(buildResult)}\n\`\`\`` };
  }
}

describe("Main Loop on fakes", () => {
  it("takes an Idea the Owner moved to Backlog through Triage to Ready, then builds, gates and merges it", async () => {
    const idea: Issue = { ...MainLoop.readyIssue("FAC-1", 0), status: "Idea", description: "", priority: "none" };
    const loop = await MainLoop.create([idea]);
    await loop.tracker.setStatus(idea.id, "Backlog");

    await loop.triage([{ issueId: idea.id, fieldWrites: { description: ACCEPTANCE_CRITERIA, priority: "medium" }, rank: 1, ready: true }]);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());
    await loop.codeHost.approve(1, OWNER);
    await loop.ownerDecision(1);

    assert.equal(loop.tracker.issue(idea.id).status, "Done");
    assert.equal(loop.tracker.issue(idea.id).description, ACCEPTANCE_CRITERIA);
    assert.ok(loop.buildHarnesses[0]?.requests[0]?.prompt.includes(ACCEPTANCE_CRITERIA));
    assert.deepEqual(
      loop.tracker.statusChanges.map((change) => change.status),
      ["Backlog", "Ready", "Building", "In Review", "Done"],
    );
    assert.deepEqual(
      loop.tracker.comments.map((comment) => RunComment.parse(comment.body)?.step),
      ["triage", "build", "gate", "owner-decision"],
    );
  });

  it("builds a Ready Issue into an open PR with a run comment", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);

    await loop.build();

    assert.equal(loop.tracker.issue(issue.id).status, "In Review");
    assert.deepEqual(
      loop.codeHost.openedPullRequests.map((draft) => draft.branch),
      ["factory/FAC-1"],
    );
    assert.equal(loop.tracker.pullRequestLinks.length, 1);
    assert.deepEqual(
      loop.tracker.comments.map((comment) => RunComment.parse(comment.body)?.step),
      ["build"],
    );
  });

  it("never builds a Held Ready Issue across ticks", async () => {
    const eligible = MainLoop.readyIssue("FAC-2", 2);
    const held = { ...MainLoop.readyIssue("FAC-1", 1), held: true };
    const loop = await MainLoop.create([eligible, held]);

    await loop.build();
    const secondTick = await loop.build();

    assert.deepEqual(secondTick, { kind: "idle", reason: "no-ready-issue" });
    assert.equal(loop.tracker.issue(held.id).status, "Ready");
    assert.deepEqual(
      loop.codeHost.openedPullRequests.map((draft) => draft.branch),
      ["factory/FAC-2"],
    );
  });

  it("never builds a Blocked Ready Issue across ticks", async () => {
    const eligible = MainLoop.readyIssue("FAC-2", 2);
    const blocked: Issue = { ...MainLoop.readyIssue("FAC-1", 1), blockers: [{ id: "id-FAC-9", status: "Backlog" }] };
    const loop = await MainLoop.create([eligible, blocked]);

    await loop.build();
    const secondTick = await loop.build();

    assert.deepEqual(secondTick, { kind: "idle", reason: "no-ready-issue" });
    assert.equal(loop.tracker.issue(blocked.id).status, "Ready");
    assert.deepEqual(
      loop.codeHost.openedPullRequests.map((draft) => draft.branch),
      ["factory/FAC-2"],
    );
  });

  it("does not start a second Ready Issue while the first is Building", async () => {
    const first = MainLoop.readyIssue("FAC-1", 1);
    const second = MainLoop.readyIssue("FAC-2", 2);
    const loop = await MainLoop.create([first, second]);

    await loop.startBuild();
    const secondTick = await loop.startBuild();

    assert.deepEqual(secondTick, { kind: "idle", reason: "building" });
    assert.equal(loop.tracker.issue(first.id).status, "Building");
    assert.equal(loop.tracker.issue(second.id).status, "Ready");
  });

  it("idles the fourth Build of a day", async () => {
    const issues = ["FAC-1", "FAC-2", "FAC-3", "FAC-4"].map((identifier, index) => MainLoop.readyIssue(identifier, index));
    const loop = await MainLoop.create(issues);

    for (const issue of issues.slice(0, 3)) {
      await loop.build();
      await loop.tracker.setStatus(issue.id, "Done");
    }
    const fourthTick = await loop.build();

    assert.deepEqual(fourthTick, { kind: "idle", reason: "builds-today" });
    assert.equal(loop.codeHost.openedPullRequests.length, 3);
    assert.equal(loop.tracker.issue("id-FAC-4").status, "Ready");
  });

  it("returns the Issue to Backlog with needs-owner when the agent job hands off nothing, then builds the next one", async () => {
    const failing = MainLoop.readyIssue("FAC-1", 1);
    const next = MainLoop.readyIssue("FAC-2", 2);
    const loop = await MainLoop.create([failing, next]);

    await loop.buildWithAgentJobHandingOffNothing();
    const secondTick = await loop.build();

    assert.equal(loop.tracker.issue(failing.id).status, "Backlog");
    assert.deepEqual(loop.tracker.addedLabels, [{ issueId: failing.id, label: "needs-owner" }]);
    assert.equal(secondTick.kind, "built");
    assert.deepEqual(
      loop.codeHost.openedPullRequests.map((draft) => draft.branch),
      ["factory/FAC-2"],
    );
  });

  it("counts a failed Build toward the Builds of the day", async () => {
    const issues = ["FAC-1", "FAC-2", "FAC-3", "FAC-4"].map((identifier, index) => MainLoop.readyIssue(identifier, index));
    const loop = await MainLoop.create(issues);

    await loop.buildWithAgentJobHandingOffNothing();
    for (const issue of issues.slice(1, 3)) {
      await loop.build();
      await loop.tracker.setStatus(issue.id, "Done");
    }
    const fourthTick = await loop.build();

    assert.deepEqual(fourthTick, { kind: "idle", reason: "builds-today" });
    assert.equal(loop.codeHost.openedPullRequests.length, 2);
    assert.equal(loop.tracker.issue("id-FAC-4").status, "Ready");
  });

  it("returns the Issue to Ready with its PR still open when the Reviewability Check fails after CI passed", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    loop.passChecksOf(issue);

    const gateOutcome = await loop.gate(1, MainLoop.reviewabilityFail());

    assert.deepEqual(gateOutcome, { kind: "failed", issue: { ...issue, status: "In Review" }, report: REVIEWABILITY_FAIL_REPORT });
    assert.equal(loop.tracker.issue(issue.id).status, "Ready");
    assert.equal((await loop.codeHost.readPullRequest(1)).state, "open");
    assert.deepEqual(
      loop.tracker.comments.map((comment) => RunComment.parse(comment.body)?.step),
      ["build", "gate"],
    );
    assert.equal(RunComment.parse(loop.tracker.comments[1]?.body ?? "")?.headSha, "head-of-factory/FAC-1");
  });

  it("does not count a Gate toward the Builds of the day", async () => {
    const issues = ["FAC-1", "FAC-2", "FAC-3"].map((identifier, index) => MainLoop.readyIssue(identifier, index));
    const [gated] = issues;
    assert.ok(gated);
    const loop = await MainLoop.create(issues);
    await loop.build();
    loop.passChecksOf(gated);
    await loop.gate(1, MainLoop.reviewabilityFail());
    await loop.tracker.setStatus(gated.id, "Done");

    await loop.build();
    const thirdBuild = await loop.build();

    assert.equal(thirdBuild.kind, "built");
    assert.equal(loop.codeHost.openedPullRequests.length, 3);
  });

  it("fixes a gated PR on its own branch, then passes its Gate with the Issue In Review", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());

    const fixOutcome = await loop.build();
    await loop.passChecksOfHead(1);
    const gateOutcome = await loop.gate(1, MainLoop.reviewabilityPass());

    assert.equal(fixOutcome.kind, "built");
    assert.ok(loop.buildHarnesses[1]?.requests[0]?.prompt.includes(`## Gate report\n\n${REVIEWABILITY_FAIL_REPORT}`));
    assert.equal(loop.codeHost.openedPullRequests.length, 1);
    assert.deepEqual(loop.codeHost.pushedBranches.map((push) => push.branch), ["factory/FAC-1"]);
    assert.deepEqual(gateOutcome, { kind: "passed", issue: { ...issue, status: "In Review" } });
    assert.equal(loop.tracker.issue(issue.id).status, "In Review");
    const runRecords = loop.tracker.comments.map((comment) => RunComment.parse(comment.body));
    assert.deepEqual(
      runRecords.map((record) => [record?.step, record?.result, record?.from]),
      [
        ["build", "succeeded", "ready"],
        ["gate", "failed", undefined],
        ["build", "succeeded", "gate"],
        ["gate", "succeeded", undefined],
      ],
    );
    const fixedHeadSha = (await loop.codeHost.readPullRequest(1)).headSha;
    assert.notEqual(runRecords[1]?.headSha, fixedHeadSha);
    assert.equal(runRecords[3]?.headSha, fixedHeadSha);
  });

  it("escalates the third failed Gate round to the Owner, then builds the next Ready Issue", async () => {
    const escalated = MainLoop.readyIssue("FAC-1", 1);
    const next = MainLoop.readyIssue("FAC-2", 2);
    const loop = await MainLoop.create([escalated, next], NEXT_DAY_TICK_TIMES);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());
    await loop.build();
    await loop.failChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());
    await loop.build();
    await loop.passChecksOfHead(1);

    const thirdGate = await loop.gate(1, MainLoop.reviewabilityFail());
    const nextTick = await loop.build();

    assert.equal(thirdGate.kind, "escalated");
    assert.equal(loop.tracker.issue(escalated.id).status, "Backlog");
    assert.deepEqual(loop.tracker.addedLabels, [{ issueId: escalated.id, label: "needs-owner" }]);
    assert.equal((await loop.codeHost.readPullRequest(1)).state, "closed");
    const escalation = loop.tracker.comments.filter((comment) => comment.issueId === escalated.id).at(-1);
    assert.ok(escalation);
    assert.ok(escalation.body.includes(`Round 1 at head-of-factory/FAC-1:\n\n${REVIEWABILITY_FAIL_REPORT}`));
    assert.ok(escalation.body.includes(`:\n\n${CI_FAIL_REPORT}\n\nRound 3 at `));
    assert.equal(nextTick.kind, "built");
    assert.deepEqual(
      loop.codeHost.openedPullRequests.map((draft) => draft.branch),
      ["factory/FAC-1", "factory/FAC-2"],
    );
  });

  it("keeps an escalated needs-owner Issue out of Ready through the next Triage, so its Gate rounds wait for the Owner", async () => {
    const escalated = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([escalated], NEXT_DAY_TICK_TIMES);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());
    await loop.build();
    await loop.failChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());

    const triage = await loop.triage([{ issueId: escalated.id, rank: 2, ready: true }]);

    assert.deepEqual(triage, { triaged: [{ ...escalated, status: "Backlog", needsOwner: true }] });
    assert.equal(loop.tracker.issue(escalated.id).rank, 2);
    assert.equal(loop.tracker.issue(escalated.id).status, "Backlog");
    assert.equal(loop.tracker.statusChanges.at(-1)?.status, "Backlog");
    assert.equal(RunComment.parse(loop.tracker.comments.at(-1)?.body ?? "")?.step, "triage");
  });

  it("merges a PR the Owner approved after its Gate passed and sets the Issue to Done", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());

    await loop.codeHost.approve(1, OWNER);
    const decision = await loop.ownerDecision(1);

    assert.deepEqual(decision, { kind: "merged", issue: { ...issue, status: "In Review" } });
    assert.equal((await loop.codeHost.readPullRequest(1)).state, "merged");
    assert.equal(loop.tracker.issue(issue.id).status, "Done");
    assert.deepEqual(
      loop.tracker.comments.map((comment) => [RunComment.parse(comment.body)?.step, RunComment.parse(comment.body)?.result]),
      [
        ["build", "succeeded"],
        ["gate", "succeeded"],
        ["owner-decision", "succeeded"],
      ],
    );
  });

  it("sets the Issue to Done when the Owner merged its PR by hand", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());

    const { headSha } = await loop.codeHost.readPullRequest(1);
    await loop.codeHost.mergePullRequest(1, headSha);
    const decision = await loop.ownerDecision(1);

    assert.deepEqual(decision, { kind: "merge-recorded", issue: { ...issue, status: "In Review" } });
    assert.equal(loop.tracker.issue(issue.id).status, "Done");
    assert.deepEqual(await loop.tracker.listIssues("In Review"), []);
  });

  it("cancels the Issue of a PR the Owner rejected with /reject after its Gate passed, and ignores the close that follows", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());

    await loop.codeHost.requestReject(1, OWNER, REJECT_REASON);
    const decision = await loop.ownerDecision(1);
    const closeEventDecision = await loop.ownerDecision(1);

    assert.deepEqual(decision, { kind: "rejected", issue: { ...issue, status: "In Review" } });
    assert.deepEqual(closeEventDecision, { kind: "no-decision" });
    assert.equal((await loop.codeHost.readPullRequest(1)).state, "closed");
    assert.equal(loop.tracker.issue(issue.id).status, "Canceled");
    const runComments = loop.tracker.comments.filter((comment) => RunComment.parse(comment.body) !== undefined);
    assert.deepEqual(
      runComments.map((comment) => RunComment.parse(comment.body)?.step),
      ["build", "gate", "owner-decision"],
    );
    assert.ok(runComments.at(-1)?.body.includes(REJECT_REASON));
  });

  it("cancels the Issue of a PR the Owner closed without merging, with no reason given", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());

    await loop.codeHost.closeAs(1, OWNER);
    const decision = await loop.ownerDecision(1);

    assert.deepEqual(decision, { kind: "rejected", issue: { ...issue, status: "In Review" } });
    assert.equal(loop.tracker.issue(issue.id).status, "Canceled");
    assert.match(loop.tracker.comments.at(-1)?.body ?? "", /No reason given/);
  });

  it("keeps an escalated Issue in Backlog when the Gate's close of its PR, made with the Owner's token, runs the Owner Decision", async () => {
    const escalated = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([escalated], NEXT_DAY_TICK_TIMES);
    loop.codeHost.tokenLogin = OWNER;
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());
    await loop.build();
    await loop.failChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());

    const closeEventDecision = await loop.ownerDecision(1);

    assert.deepEqual(closeEventDecision, { kind: "no-decision" });
    assert.equal(loop.tracker.issue(escalated.id).status, "Backlog");
    assert.deepEqual(loop.tracker.addedLabels, [{ issueId: escalated.id, label: "needs-owner" }]);
  });

  it("rebuilds a PR the Owner sent back with /reimplement from Ready, with the note in the prompt and the Gate rounds reset", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue], REIMPLEMENT_TICK_TIMES);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());
    await loop.build();
    await loop.failChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());

    await loop.codeHost.requestReimplement(1, OWNER, REIMPLEMENT_NOTE);
    const decision = await loop.ownerDecision(1);
    const freshBuild = await loop.build();
    await loop.passChecksOfHead(2);
    const gateOfFreshBuild = await loop.gate(2, MainLoop.reviewabilityFail());

    assert.deepEqual(decision, { kind: "reimplemented", issue: { ...issue, status: "In Review" } });
    assert.equal((await loop.codeHost.readPullRequest(1)).state, "closed");
    assert.deepEqual(loop.codeHost.deletedBranches, ["factory/FAC-1"]);
    assert.equal(freshBuild.kind, "built");
    assert.deepEqual(
      loop.codeHost.openedPullRequests.map((draft) => draft.branch),
      ["factory/FAC-1", "factory/FAC-1"],
    );
    const freshPrompt = loop.buildHarnesses[3]?.requests[0]?.prompt ?? "";
    assert.ok(freshPrompt.includes("## Issue comments"));
    assert.ok(freshPrompt.includes(REIMPLEMENT_NOTE));
    assert.ok(!freshPrompt.includes("## Fix Build"));
    const runRecords = loop.tracker.comments.flatMap((comment) => RunComment.parse(comment.body) ?? []);
    assert.deepEqual(
      runRecords.slice(-3).map((record) => [record.step, record.result, record.from]),
      [
        ["owner-decision", "succeeded", undefined],
        ["build", "succeeded", "ready"],
        ["gate", "failed", undefined],
      ],
    );
    assert.equal(gateOfFreshBuild.kind, "failed");
    assert.equal(loop.tracker.issue(issue.id).status, "Ready");
    assert.deepEqual(loop.tracker.addedLabels, []);
  });

  it("merges main into a waiting Factory PR when the Owner's own PR merges into main, then gates its new head", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    const builtHead = (await loop.codeHost.readPullRequest(1)).headSha;

    await loop.mergeOwnerPullRequest();
    const mainMoved = await loop.mainMoved();
    await loop.passChecksOfHead(1);
    const gateOutcome = await loop.gate(1, MainLoop.reviewabilityPass());

    assert.deepEqual(
      mainMoved.updated.map((pullRequest) => pullRequest.number),
      [1],
    );
    const updatedHead = (await loop.codeHost.readPullRequest(1)).headSha;
    assert.notEqual(updatedHead, builtHead);
    assert.deepEqual(gateOutcome, { kind: "passed", issue: { ...issue, status: "In Review" } });
    assert.deepEqual(
      loop.tracker.statusChanges.map((change) => change.status),
      ["Building", "In Review"],
    );
    const runRecords = loop.tracker.comments.flatMap((comment) => RunComment.parse(comment.body) ?? []);
    assert.deepEqual(
      runRecords.map((record) => [record.step, record.result]),
      [
        ["build", "succeeded"],
        ["main-moved", "succeeded"],
        ["gate", "succeeded"],
      ],
    );
    assert.equal(runRecords[2]?.headSha, updatedHead);
  });

  it("returns a waiting PR that conflicts with main to Ready, fixes it in a fix Build, passes its Gate and merges main into it cleanly when main moves again", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    await loop.mergeOwnerPullRequest();
    loop.codeHost.conflictWithMain("factory/FAC-1");

    const mainMoved = await loop.mainMoved();
    const fixOutcome = await loop.build();
    await loop.passChecksOfHead(1);
    const gateOutcome = await loop.gate(1, MainLoop.reviewabilityPass());
    const mainMovedAgain = await loop.mainMoved();

    assert.deepEqual(
      mainMoved.conflicted.map((pullRequest) => pullRequest.number),
      [1],
    );
    assert.equal(fixOutcome.kind, "built");
    assert.ok(loop.buildHarnesses[1]?.requests[0]?.prompt.includes("## Gate report\n\nPR #1 conflicts with the default branch"));
    assert.deepEqual(gateOutcome, { kind: "passed", issue: { ...issue, status: "In Review" } });
    assert.deepEqual(
      mainMovedAgain.updated.map((pullRequest) => pullRequest.number),
      [1],
    );
    assert.deepEqual(
      loop.tracker.statusChanges.map((change) => change.status),
      ["Building", "In Review", "Ready", "Building", "In Review"],
    );
    const runRecords = loop.tracker.comments.flatMap((comment) => RunComment.parse(comment.body) ?? []);
    assert.deepEqual(
      runRecords.map((record) => [record.step, record.result, record.from]),
      [
        ["build", "succeeded", "ready"],
        ["gate", "failed", undefined],
        ["build", "succeeded", "gate"],
        ["gate", "succeeded", undefined],
        ["main-moved", "succeeded", undefined],
      ],
    );
  });

  it("escalates to the Owner when main moves into a conflict on the third Gate round", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue], NEXT_DAY_TICK_TIMES);
    await loop.build();
    loop.codeHost.conflictWithMain("factory/FAC-1");
    await loop.mainMoved();
    await loop.build();
    loop.codeHost.conflictWithMain("factory/FAC-1");
    await loop.mainMoved();
    await loop.build();
    loop.codeHost.conflictWithMain("factory/FAC-1");

    const thirdConflict = await loop.mainMoved();

    assert.deepEqual(
      thirdConflict.escalated.map((pullRequest) => pullRequest.number),
      [1],
    );
    assert.equal(loop.tracker.issue(issue.id).status, "Backlog");
    assert.deepEqual(loop.tracker.addedLabels, [{ issueId: issue.id, label: "needs-owner" }]);
    assert.equal((await loop.codeHost.readPullRequest(1)).state, "closed");
    const escalation = loop.tracker.comments.at(-1)?.body ?? "";
    assert.ok(escalation.includes("Round 1 at head-of-factory/FAC-1:\n\nPR #1 conflicts with the default branch"));
    assert.ok(escalation.includes("Round 3 at head-of-factory/FAC-1-push-2:\n\nPR #1 conflicts with the default branch"));
  });

  it("gives the fix Build both its Gate report and a conflict with main found while its Issue waited in Ready, without adding a Gate round", async () => {
    const issue = MainLoop.readyIssue("FAC-1", 1);
    const loop = await MainLoop.create([issue]);
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());
    await loop.mergeOwnerPullRequest();
    loop.codeHost.conflictWithMain("factory/FAC-1");

    const mainMoved = await loop.mainMoved();
    const fixOutcome = await loop.build();

    assert.deepEqual(
      mainMoved.conflicted.map((pullRequest) => pullRequest.number),
      [1],
    );
    assert.equal(fixOutcome.kind, "built");
    const fixPrompt = loop.buildHarnesses[1]?.requests[0]?.prompt ?? "";
    assert.ok(fixPrompt.includes(`## Gate report\n\n${REVIEWABILITY_FAIL_REPORT}\n\nPR #1 conflicts with the default branch`));
    const runRecords = loop.tracker.comments.flatMap((comment) => RunComment.parse(comment.body) ?? []);
    assert.equal(GateRounds.failedRounds(runRecords).length, 1);
  });

  it("runs the whole Main Loop: Ideas through Triage, a Gate fail fixed by a Build, then an approve, a reimplement and a reject, within the Builds of a day", async () => {
    const ideaOf = (identifier: string): Issue => ({ ...MainLoop.readyIssue(identifier, 0), status: "Idea", description: "", priority: "none" });
    const ideas = [ideaOf("FAC-1"), ideaOf("FAC-2"), ideaOf("FAC-3")];
    const [approved, reimplemented, rejected] = ["id-FAC-1", "id-FAC-2", "id-FAC-3"] as const;
    const loop = await MainLoop.create(ideas, FULL_LOOP_TICK_TIMES);
    for (const idea of ideas) await loop.tracker.setStatus(idea.id, "Backlog");

    await loop.triage(ideas.map((idea, index) => ({ issueId: idea.id, fieldWrites: { description: ACCEPTANCE_CRITERIA, priority: "medium" }, rank: index + 1, ready: true })));
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityFail());
    await loop.build();
    await loop.passChecksOfHead(1);
    await loop.gate(1, MainLoop.reviewabilityPass());
    await loop.codeHost.approve(1, OWNER);
    await loop.ownerDecision(1);
    await loop.build();
    const fourthBuildOfTheDay = await loop.build();
    await loop.build();
    await loop.passChecksOfHead(2);
    await loop.gate(2, MainLoop.reviewabilityPass());
    await loop.passChecksOfHead(3);
    await loop.gate(3, MainLoop.reviewabilityPass());
    await loop.codeHost.requestReimplement(2, OWNER, REIMPLEMENT_NOTE);
    await loop.ownerDecision(2);
    await loop.codeHost.requestReject(3, OWNER, REJECT_REASON);
    await loop.ownerDecision(3);
    await loop.build();

    assert.deepEqual(fourthBuildOfTheDay, { kind: "idle", reason: "builds-today" });
    assert.deepEqual(StatusHistory.of(loop, approved), ["Backlog", "Ready", "Building", "In Review", "Ready", "Building", "In Review", "Done"]);
    assert.deepEqual(StatusHistory.of(loop, reimplemented), ["Backlog", "Ready", "Building", "In Review", "Ready", "Building", "In Review"]);
    assert.deepEqual(StatusHistory.of(loop, rejected), ["Backlog", "Ready", "Building", "In Review", "Canceled"]);
    assert.deepEqual(StatusHistory.runRecordsOf(loop, approved), [
      ["triage", "succeeded"],
      ["build", "succeeded"],
      ["gate", "failed"],
      ["build", "succeeded"],
      ["gate", "succeeded"],
      ["owner-decision", "succeeded"],
    ]);
    assert.deepEqual(StatusHistory.runRecordsOf(loop, reimplemented), [
      ["triage", "succeeded"],
      ["build", "succeeded"],
      ["gate", "succeeded"],
      ["owner-decision", "succeeded"],
      ["build", "succeeded"],
    ]);
    assert.deepEqual(StatusHistory.runRecordsOf(loop, rejected), [
      ["triage", "succeeded"],
      ["build", "succeeded"],
      ["gate", "succeeded"],
      ["owner-decision", "succeeded"],
    ]);
    assert.deepEqual(loop.codeHost.mergedPullRequests, [1]);
    assert.deepEqual(loop.codeHost.closedPullRequests, [2, 3]);
    assert.deepEqual(
      loop.codeHost.openedPullRequests.map((draft) => draft.branch),
      ["factory/FAC-1", "factory/FAC-2", "factory/FAC-3", "factory/FAC-2"],
    );
    const buildPrompts = loop.buildHarnesses.map((harness) => harness.requests[0]?.prompt ?? "");
    assert.equal(buildPrompts.length, 5);
    assert.ok(buildPrompts.every((prompt) => prompt.includes(ACCEPTANCE_CRITERIA)));
    assert.ok(buildPrompts[1]?.includes(`## Gate report\n\n${REVIEWABILITY_FAIL_REPORT}`));
    assert.ok(buildPrompts[4]?.includes(REIMPLEMENT_NOTE));
    assert.ok(loop.tracker.comments.some((comment) => comment.issueId === rejected && comment.body.includes(REJECT_REASON)));
  });
});
