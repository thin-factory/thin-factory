import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { BuildHandoff } from "../../src/cli/build-handoff.ts";
import { GateHandoff } from "../../src/cli/gate-handoff.ts";
import { StartedBuildFile } from "../../src/cli/started-build-file.ts";
import { StartedGateFile } from "../../src/cli/started-gate-file.ts";
import { StartedTriageFile } from "../../src/cli/started-triage-file.ts";
import { TriageHandoff } from "../../src/cli/triage-handoff.ts";
import { TriageInputFile } from "../../src/cli/triage-input-file.ts";
import { FactoryProgram } from "../../src/cli/program.ts";
import { DEFAULT_CAPS } from "../../src/domain/caps.ts";
import type { Issue } from "../../src/domain/issue.ts";
import { RunComment } from "../../src/domain/run-comment.ts";
import type { RunRecord } from "../../src/domain/run-record.ts";
import { ProcessRunner } from "../../src/process/process-runner.ts";
import { BuildAgent } from "../../src/steps/build-agent.ts";
import { BuildStep, type StartedBuild } from "../../src/steps/build-step.ts";
import { GateStep, type StartedGate } from "../../src/steps/gate-step.ts";
import { InitStep } from "../../src/steps/init-step.ts";
import { MainMovedStep } from "../../src/steps/main-moved-step.ts";
import { OwnerDecisionStep } from "../../src/steps/owner-decision-step.ts";
import { ReviewabilityAgent } from "../../src/steps/reviewability-agent.ts";
import { TriageAgent } from "../../src/steps/triage-agent.ts";
import { TriageStep } from "../../src/steps/triage-step.ts";
import { FakeCodeHost } from "../fakes/fake-code-host.ts";
import { FakeHarness } from "../fakes/fake-harness.ts";
import { FakeTracker } from "../fakes/fake-tracker.ts";
import { GitRepositories } from "../support/git-repositories.ts";

const READY_ISSUE: Issue = {
  id: "issue-1",
  identifier: "FAC-1",
  title: "Let visitors leave kudos",
  description: "Visitors can post a kudos message on a page.",
  status: "Ready",
  priority: "medium",
  rank: 1,
  held: false,
  needsOwner: false,
  blockers: [],
};

const BRANCH = GitRepositories.FACTORY_BRANCH;
const STARTED_BUILD: StartedBuild = { issue: READY_ISSUE, branch: BRANCH, startedAt: "2026-12-02T09:00:00.000Z", issueComments: [], from: "ready" };
const BRIEF_PATH = "decision-brief.md";
const DECISION_BRIEF = "## Why\n";
const HEAD_SHA = "head-sha-1";
const STARTED_GATE: StartedGate = {
  issue: { ...READY_ISSUE, status: "In Review" },
  pullRequestNumber: 7,
  headSha: HEAD_SHA,
  pullRequestBody: DECISION_BRIEF,
  startedAt: "2026-12-02T10:00:00.000Z",
};
const OWNER = "mohasarc";
const BACKLOG_ISSUE: Issue = { ...READY_ISSUE, id: "issue-2", identifier: "FAC-2", status: "Backlog", priority: "none" };
const PRIORITIES = ["Visitors first"];
const TRIAGE_PROPOSAL = { issueId: BACKLOG_ISSUE.id, fieldWrites: { priority: "high" }, labels: [], rank: 2, ready: true } as const;
const PULL_REQUEST = { number: 7, url: "https://code-host.test/pull/7", branch: BRANCH, headSha: HEAD_SHA, body: DECISION_BRIEF, state: "open", fromFork: false } as const;

class EarlierGateRounds {
  static async seed(tracker: FakeTracker, failedRoundCount: number): Promise<void> {
    const freshBuild: RunRecord = { step: "build", result: "succeeded", startedAt: "2026-12-01T06:00:00.000Z", endedAt: "2026-12-01T06:30:00.000Z", from: "ready" };
    await tracker.comment(READY_ISSUE.id, RunComment.format(freshBuild));
    for (let round = 1; round <= failedRoundCount; round++) {
      const failedAt = `2026-12-01T0${String(round + 6)}:00:00.000Z`;
      const failure: RunRecord = { step: "gate", result: "failed", startedAt: failedAt, endedAt: failedAt, headSha: `earlier-head-sha-${String(round)}`, report: `Round ${String(round)} failed.` };
      await tracker.comment(READY_ISSUE.id, RunComment.format(failure));
      const fixedAt = `2026-12-01T0${String(round + 6)}:30:00.000Z`;
      const fixBuild: RunRecord = { step: "build", result: "succeeded", startedAt: fixedAt, endedAt: fixedAt, from: "gate" };
      await tracker.comment(READY_ISSUE.id, RunComment.format(fixBuild));
    }
  }
}

class OutputCapture {
  readonly written: string[] = [];

  readonly writeOut = (text: string): void => {
    this.written.push(text);
  };
}

class ProgramScenarios {
  static async create(issues: readonly Issue[]) {
    const { workingDirectory } = await GitRepositories.withFactoryBranch();
    await writeFile(path.join(workingDirectory, BRIEF_PATH), DECISION_BRIEF);
    const filesDirectory = await mkdtemp(path.join(tmpdir(), "factory-program-"));
    const startedBuildPath = path.join(filesDirectory, "started-build.json");
    const startedGatePath = path.join(filesDirectory, "started-gate.json");
    const startedTriagePath = path.join(filesDirectory, "started-triage.json");
    const triageInputPath = path.join(filesDirectory, "triage-input.json");
    const handoffDirectory = path.join(filesDirectory, "handoff");
    const initDirectory = await mkdtemp(path.join(tmpdir(), "factory-program-init-"));
    const initTeamKeys: string[] = [];
    const tracker = new FakeTracker(issues);
    const codeHost = new FakeCodeHost();
    codeHost.addPullRequest(PULL_REQUEST);
    const buildResult = { kind: "pull-request", branch: BRANCH, title: READY_ISSUE.title, briefPath: BRIEF_PATH };
    const harness = new FakeHarness([{ succeeded: true, output: `\`\`\`json\n${JSON.stringify(buildResult)}\n\`\`\`` }]);
    const reviewabilityHarness = new FakeHarness([{ succeeded: true, output: `\`\`\`json\n${JSON.stringify({ verdict: "pass" })}\n\`\`\`` }]);
    const triageHarness = new FakeHarness([{ succeeded: true, output: `\`\`\`json\n${JSON.stringify([TRIAGE_PROPOSAL])}\n\`\`\`` }]);
    const root = {
      initStep: (teamKey: string) => {
        initTeamKeys.push(teamKey);
        return new InitStep(tracker, initDirectory);
      },
      triageStep: () => Promise.resolve(new TriageStep({ tracker, codeHost }, { now: () => new Date(), caps: DEFAULT_CAPS, priorities: PRIORITIES })),
      triageAgent: () => new TriageAgent(triageHarness, workingDirectory),
      triageHandoff: (directory: string) => new TriageHandoff(directory),
      buildStep: () => Promise.resolve(new BuildStep({ tracker, codeHost }, { now: () => new Date(), caps: DEFAULT_CAPS })),
      buildAgent: () => Promise.resolve(new BuildAgent(harness, { projectDirectory: workingDirectory, checkCommands: [] })),
      buildHandoff: (directory: string) => new BuildHandoff({ directory, projectDirectory: workingDirectory, processRunner: new ProcessRunner() }),
      gateStep: () => Promise.resolve(new GateStep({ tracker, codeHost }, { now: () => new Date(), caps: DEFAULT_CAPS, ciWorkflow: "CI" })),
      reviewabilityAgent: (pullRequestDirectory: string) =>
        Promise.resolve(new ReviewabilityAgent(reviewabilityHarness, { projectDirectory: workingDirectory, pullRequestDirectory })),
      gateHandoff: (directory: string) => new GateHandoff(directory),
      ownerDecisionStep: () => Promise.resolve(new OwnerDecisionStep({ tracker, codeHost }, { now: () => new Date(), caps: DEFAULT_CAPS, owners: [OWNER] })),
      mainMovedStep: () => Promise.resolve(new MainMovedStep({ tracker, codeHost }, { now: () => new Date(), caps: DEFAULT_CAPS })),
    };
    const output = new OutputCapture();
    const run = (args: readonly string[]) => FactoryProgram.create(root).configureOutput(output).parseAsync(args, { from: "user" });
    return {
      initDirectory,
      initTeamKeys,
      tracker,
      codeHost,
      harness,
      reviewabilityHarness,
      triageHarness,
      startedBuildPath,
      startedGatePath,
      startedTriagePath,
      triageInputPath,
      handoffDirectory,
      root,
      output,
      run,
    };
  }
}

describe("FactoryProgram", () => {
  it("lists the build command in its help", async () => {
    const { root } = await ProgramScenarios.create([]);

    const help = FactoryProgram.create(root).helpInformation();

    assert.match(help, /^\s+build\b/m);
  });

  it("lists the gate command in its help", async () => {
    const { root } = await ProgramScenarios.create([]);

    assert.match(FactoryProgram.create(root).helpInformation(), /^\s+gate\b/m);
  });

  it("lists the start, agent and finish subcommands of build", async () => {
    const { root } = await ProgramScenarios.create([]);

    const buildCommand = FactoryProgram.create(root).commands.find((command) => command.name() === "build");

    assert.deepEqual(
      buildCommand?.commands.map((command) => command.name()),
      ["start", "agent", "finish"],
    );
  });
});

describe("FactoryProgram triage", () => {
  it("lists the triage command in its help", async () => {
    const { root } = await ProgramScenarios.create([]);

    assert.match(FactoryProgram.create(root).helpInformation(), /^\s+triage\b/m);
  });

  it("lists the start, agent and finish subcommands of triage", async () => {
    const { root } = await ProgramScenarios.create([]);

    const triageCommand = FactoryProgram.create(root).commands.find((command) => command.name() === "triage");

    assert.deepEqual(
      triageCommand?.commands.map((command) => command.name()),
      ["start", "agent", "finish"],
    );
  });
});

describe("FactoryProgram triage start", () => {
  it("records the started Triage and the Triage input of the Backlog Issues and prints it", async () => {
    const { tracker, startedTriagePath, triageInputPath, output, run } = await ProgramScenarios.create([BACKLOG_ISSUE, READY_ISSUE]);

    await run(["triage", "start", "--started-triage", startedTriagePath, "--input", triageInputPath]);

    assert.deepEqual((await StartedTriageFile.read(startedTriagePath)).issueIds, [BACKLOG_ISSUE.id]);
    assert.deepEqual(await TriageInputFile.read(triageInputPath), { issues: [BACKLOG_ISSUE], priorities: PRIORITIES });
    assert.deepEqual(tracker.statusChanges, []);
    assert.deepEqual(output.written, ["Started the Triage of 1 Backlog Issue\n"]);
  });

  it("prints why the Triage idled and records neither file", async () => {
    const { startedTriagePath, triageInputPath, output, run } = await ProgramScenarios.create([READY_ISSUE]);

    await run(["triage", "start", "--started-triage", startedTriagePath, "--input", triageInputPath]);

    assert.deepEqual(output.written, ["Triage idle: no-backlog-issue\n"]);
    await assert.rejects(access(startedTriagePath));
    await assert.rejects(access(triageInputPath));
  });
});

describe("FactoryProgram triage agent", () => {
  it("runs the TriageAgent on the Triage input and hands off its proposals", async () => {
    const { triageHarness, triageInputPath, handoffDirectory, root, output, run } = await ProgramScenarios.create([]);
    await TriageInputFile.write(triageInputPath, { issues: [BACKLOG_ISSUE], priorities: PRIORITIES });

    await run(["triage", "agent", "--input", triageInputPath, "--handoff", handoffDirectory]);

    assert.ok(triageHarness.requests[0]?.prompt.includes("## Priorities\n\n- Visitors first"));
    assert.deepEqual(await root.triageHandoff(handoffDirectory).readResult(), { kind: "proposals", proposals: [TRIAGE_PROPOSAL] });
    assert.deepEqual(output.written, ["Handed off the Triage of 1 Backlog Issue: proposals\n"]);
  });
});

describe("FactoryProgram triage finish", () => {
  class TriageFinishScenarios {
    static async create() {
      const scenario = await ProgramScenarios.create([BACKLOG_ISSUE]);
      await StartedTriageFile.write(scenario.startedTriagePath, { issueIds: [BACKLOG_ISSUE.id], startedAt: "2026-12-02T06:00:00.000Z" });
      const finish = (agentJobResult: string) =>
        scenario.run(["triage", "finish", "--started-triage", scenario.startedTriagePath, "--handoff", scenario.handoffDirectory, "--agent-job-result", agentJobResult]);
      return { ...scenario, handoff: scenario.root.triageHandoff(scenario.handoffDirectory), finish };
    }
  }

  it("applies the handed-off proposals to the started Triage's Issues and prints them", async () => {
    const { tracker, handoff, output, finish } = await TriageFinishScenarios.create();
    await handoff.write({ kind: "proposals", proposals: [TRIAGE_PROPOSAL] });

    await finish("success");

    assert.deepEqual(tracker.issue(BACKLOG_ISSUE.id), { ...BACKLOG_ISSUE, status: "Ready", priority: "high", rank: 2 });
    assert.equal(RunComment.parse(tracker.comments[0]?.body ?? "")?.step, "triage");
    assert.deepEqual(output.written, ["Triaged FAC-2\n"]);
  });

  it("writes nothing and fails when the agent job succeeded but handed off nothing", async () => {
    const { tracker, output, finish } = await TriageFinishScenarios.create();

    await assert.rejects(finish("success"), /handed off no Triage result/);

    assert.deepEqual(tracker.issue(BACKLOG_ISSUE.id), BACKLOG_ISSUE);
    assert.deepEqual(tracker.comments, []);
    assert.deepEqual(output.written, []);
  });

  for (const agentJobResult of ["failure", "cancelled"]) {
    it(`writes nothing and fails without reading the handoff after an agent job ${agentJobResult}`, async () => {
      const { tracker, handoff, finish } = await TriageFinishScenarios.create();
      await handoff.write({ kind: "proposals", proposals: [TRIAGE_PROPOSAL] });

      await assert.rejects(finish(agentJobResult), new RegExp(`The Triage agent job ended with result ${agentJobResult}`));

      assert.deepEqual(tracker.issue(BACKLOG_ISSUE.id), BACKLOG_ISSUE);
      assert.deepEqual(tracker.statusChanges, []);
      assert.deepEqual(tracker.comments, []);
    });
  }
});

describe("FactoryProgram owner-decision", () => {
  const inReviewIssue: Issue = { ...READY_ISSUE, status: "In Review" };

  class OwnerDecisionScenarios {
    static async approvedAfterGate(gateResult: RunRecord["result"]) {
      const scenario = await ProgramScenarios.create([inReviewIssue]);
      const gate: RunRecord = { step: "gate", result: gateResult, startedAt: "2026-12-02T10:00:00.000Z", endedAt: "2026-12-02T10:00:00.000Z", headSha: HEAD_SHA };
      await scenario.tracker.comment(READY_ISSUE.id, RunComment.format(gate));
      await scenario.codeHost.approve(PULL_REQUEST.number, OWNER);
      return scenario;
    }
  }

  it("lists the owner-decision command in its help", async () => {
    const { root } = await ProgramScenarios.create([]);

    assert.match(FactoryProgram.create(root).helpInformation(), /^\s+owner-decision\b/m);
  });

  it("merges a PR an Owner approved after the Gate passed its head and prints it", async () => {
    const { tracker, codeHost, output, run } = await OwnerDecisionScenarios.approvedAfterGate("succeeded");

    await run(["owner-decision", "--pull-request", "7"]);

    assert.deepEqual(codeHost.mergedPullRequests, [7]);
    assert.equal(tracker.issue(READY_ISSUE.id).status, "Done");
    assert.deepEqual(output.written, ["Merged PR #7 on an Owner approval; FAC-1 is Done\n"]);
  });

  it("prints that it waits for the Gate when the Gate has not passed the approved head", async () => {
    const { codeHost, output, run } = await OwnerDecisionScenarios.approvedAfterGate("failed");

    await run(["owner-decision", "--pull-request", "7"]);

    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.equal(codeHost.pullRequestComments.length, 1);
    assert.deepEqual(output.written, ["An Owner approved PR #7, but the Gate has not passed its head; commented and waiting\n"]);
  });

  it("reimplements a PR an Owner sent back with /reimplement and prints it", async () => {
    const { tracker, codeHost, output, run } = await ProgramScenarios.create([inReviewIssue]);
    await codeHost.requestReimplement(PULL_REQUEST.number, OWNER, "Store kudos per page.");

    await run(["owner-decision", "--pull-request", "7"]);

    assert.deepEqual(codeHost.closedPullRequests, [7]);
    assert.equal(tracker.issue(READY_ISSUE.id).status, "Ready");
    assert.deepEqual(output.written, ["Closed PR #7 and deleted its branch on an Owner /reimplement; FAC-1 is Ready for a fresh Build\n"]);
  });

  it("rejects a PR an Owner rejected with /reject and prints it", async () => {
    const { tracker, codeHost, output, run } = await ProgramScenarios.create([inReviewIssue]);
    await codeHost.requestReject(PULL_REQUEST.number, OWNER, "Not needed.");

    await run(["owner-decision", "--pull-request", "7"]);

    assert.deepEqual(codeHost.closedPullRequests, [7]);
    assert.equal(tracker.issue(READY_ISSUE.id).status, "Canceled");
    assert.deepEqual(output.written, ["PR #7 is closed on an Owner reject; FAC-1 is Canceled\n"]);
  });

  it("records the merge of a PR merged without the Factory and prints it", async () => {
    const { tracker, codeHost, output, run } = await ProgramScenarios.create([inReviewIssue]);
    codeHost.addPullRequest({ ...PULL_REQUEST, state: "merged" });

    await run(["owner-decision", "--pull-request", "7"]);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Done");
    assert.deepEqual(output.written, ["PR #7 is merged; recorded FAC-1 as Done\n"]);
  });

  it("prints that there is no Owner Decision to act on", async () => {
    const { codeHost, output, run } = await ProgramScenarios.create([inReviewIssue]);

    await run(["owner-decision", "--pull-request", "7"]);

    assert.deepEqual(codeHost.mergedPullRequests, []);
    assert.deepEqual(output.written, ["No Owner Decision to act on for PR #7\n"]);
  });
});

describe("FactoryProgram main-moved", () => {
  const inReviewIssue: Issue = { ...READY_ISSUE, status: "In Review" };
  const otherInReviewIssue: Issue = { ...inReviewIssue, id: "issue-3", identifier: "FAC-3" };
  const otherPullRequest = { ...PULL_REQUEST, number: 8, url: "https://code-host.test/pull/8", branch: "factory/FAC-3", headSha: "head-sha-3" } as const;

  it("lists the main-moved command in its help", async () => {
    const { root } = await ProgramScenarios.create([]);

    assert.match(FactoryProgram.create(root).helpInformation(), /^\s+main-moved\b/m);
  });

  it("merges the default branch into the waiting Factory PRs, fails the Gate round of a conflicting one and prints both", async () => {
    const { tracker, codeHost, output, run } = await ProgramScenarios.create([inReviewIssue, otherInReviewIssue]);
    codeHost.addPullRequest(otherPullRequest);
    codeHost.conflictWithMain(otherPullRequest.branch);

    await run(["main-moved"]);

    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, [PULL_REQUEST.number]);
    assert.equal(tracker.issue(otherInReviewIssue.id).status, "Ready");
    assert.deepEqual(output.written, ["Merged the default branch into PR #7\n", "PR #8 conflicts with the default branch; failed its Gate round\n"]);
  });

  it("prints that a conflict on the last Gate round went to the Owner", async () => {
    const { tracker, codeHost, output, run } = await ProgramScenarios.create([inReviewIssue]);
    await EarlierGateRounds.seed(tracker, 2);
    codeHost.conflictWithMain(PULL_REQUEST.branch);

    await run(["main-moved"]);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
    assert.deepEqual(output.written, ["PR #7 conflicts with the default branch on the last Gate round; closed it and returned FAC-1 to Backlog for the Owner\n"]);
  });

  it("prints a PR whose update failed and fails after updating the others", async () => {
    const { codeHost, output, run } = await ProgramScenarios.create([inReviewIssue, otherInReviewIssue]);
    codeHost.addPullRequest(otherPullRequest);
    codeHost.failUpdateFromMain(PULL_REQUEST.branch, "Updating factory/FAC-1 failed: rejected");

    await assert.rejects(run(["main-moved"]), /Could not update 1 Factory PR/);

    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, [otherPullRequest.number]);
    assert.deepEqual(output.written, ["Merged the default branch into PR #8\n", "Could not update PR #7: Updating factory/FAC-1 failed: rejected\n"]);
  });

  it("prints that no Factory PR waits for the default branch", async () => {
    const { codeHost, output, run } = await ProgramScenarios.create([READY_ISSUE]);
    codeHost.addPullRequest({ ...PULL_REQUEST, state: "closed" });

    await run(["main-moved"]);

    assert.deepEqual(codeHost.pullRequestsUpdatedFromMain, []);
    assert.deepEqual(output.written, ["No Factory PR waits for the default branch\n"]);
  });
});

describe("FactoryProgram init", () => {
  const INIT_ARGUMENTS = ["init", "--team", "KUD", "--repository", "mohasarc/kudospage"];

  it("lists every command in its help", async () => {
    const { root } = await ProgramScenarios.create([]);

    const help = FactoryProgram.create(root).helpInformation();

    for (const command of ["triage", "build", "gate", "owner-decision", "main-moved", "init"]) assert.match(help, new RegExp(`^\\s+${command}\\b`, "m"));
  });

  it("prepares the Project for the team and repository and prints what it wrote and created", async () => {
    const { tracker, initDirectory, initTeamKeys, output, run } = await ProgramScenarios.create([]);
    tracker.missingStatuses = ["Idea", "In Review"];
    tracker.missingLabels = ["needs-owner", "self-healing"];

    await run(INIT_ARGUMENTS);

    assert.deepEqual(initTeamKeys, ["KUD"]);
    assert.match(await readFile(path.join(initDirectory, ".factory/config.json"), "utf8"), /"repository": "mohasarc\/kudospage"/);
    assert.deepEqual(output.written.slice(0, 3), [
      "Wrote .factory/config.json for KUD and mohasarc/kudospage; fill in its owners and checkCommands\n",
      "Created the Linear workflow states Idea, In Review\n",
      "Created the Linear labels needs-owner, self-healing\n",
    ]);
  });

  it("prints the gh commands of the secret setup and the token the Owner must make", async () => {
    const { output, run } = await ProgramScenarios.create([]);

    await run(INIT_ARGUMENTS);

    const secretSetup = output.written.slice(3);
    assert.equal(secretSetup[0], "Run these with gh, as someone allowed to change the repository's settings, to keep the Provider secrets in the factory Environment:\n");
    assert.ok(secretSetup.includes("  gh secret set LINEAR_API_KEY --env factory --repo mohasarc/kudospage\n"));
    assert.ok(secretSetup.includes("  gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo mohasarc/kudospage\n"));
    assert.equal(secretSetup.at(-1), "Make FACTORY_GITHUB_TOKEN a fine-grained token or GitHub App token without Workflows write permission.\n");
  });

  it("prints that it kept an existing Project Config and that the team had every Status and label", async () => {
    const { initDirectory, output, run } = await ProgramScenarios.create([]);
    await mkdir(path.join(initDirectory, ".factory"));
    await writeFile(path.join(initDirectory, ".factory/config.json"), "{}\n");

    await run(INIT_ARGUMENTS);

    assert.equal(await readFile(path.join(initDirectory, ".factory/config.json"), "utf8"), "{}\n");
    assert.deepEqual(output.written.slice(0, 3), [
      "Kept the existing .factory/config.json\n",
      "The Linear team KUD has every Factory Status\n",
      "The Linear team KUD has every Factory label\n",
    ]);
  });
});

describe("FactoryProgram gate", () => {
  it("lists the start, agent and finish subcommands of gate", async () => {
    const { root } = await ProgramScenarios.create([]);

    const gateCommand = FactoryProgram.create(root).commands.find((command) => command.name() === "gate");

    assert.deepEqual(
      gateCommand?.commands.map((command) => command.name()),
      ["start", "agent", "finish"],
    );
  });
});

describe("FactoryProgram build start", () => {
  it("moves the top Ready Issue to Building and records the started Build", async () => {
    const { tracker, codeHost, startedBuildPath, output, run } = await ProgramScenarios.create([READY_ISSUE]);
    codeHost.addPullRequest({ ...PULL_REQUEST, state: "closed" });

    await run(["build", "start", "--started-build", startedBuildPath]);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Building");
    assert.equal((await StartedBuildFile.read(startedBuildPath)).branch, BRANCH);
    assert.deepEqual(output.written, [`Started the Build of FAC-1 on ${BRANCH}\n`]);
  });

  it("records a fix Build of a Ready Issue with an open PR and prints the PR", async () => {
    const { startedBuildPath, output, run } = await ProgramScenarios.create([READY_ISSUE]);

    await run(["build", "start", "--started-build", startedBuildPath]);

    assert.equal((await StartedBuildFile.read(startedBuildPath)).from, "gate");
    assert.deepEqual(output.written, [`Started the fix Build of FAC-1 on ${BRANCH} for PR #7\n`]);
  });

  it("prints why the Build idled and records no started Build", async () => {
    const { startedBuildPath, output, run } = await ProgramScenarios.create([]);

    await run(["build", "start", "--started-build", startedBuildPath]);

    assert.deepEqual(output.written, ["Build idle: no-ready-issue\n"]);
    await assert.rejects(access(startedBuildPath));
  });
});

describe("FactoryProgram build agent", () => {
  it("runs the BuildAgent on the started Build and hands off its report and branch", async () => {
    const { harness, startedBuildPath, handoffDirectory, root, output, run } = await ProgramScenarios.create([]);
    await StartedBuildFile.write(startedBuildPath, STARTED_BUILD);

    await run(["build", "agent", "--started-build", startedBuildPath, "--handoff", handoffDirectory]);

    assert.ok(harness.requests[0]?.prompt.includes(READY_ISSUE.title));
    const handoff = root.buildHandoff(handoffDirectory);
    assert.deepEqual(await handoff.readReport(), { kind: "pull-request", branch: BRANCH, title: READY_ISSUE.title, decisionBrief: DECISION_BRIEF });
    await access(handoff.bundlePath);
    assert.deepEqual(output.written, ["Handed off the Build of FAC-1: pull-request\n"]);
  });
});

describe("FactoryProgram build finish", () => {
  it("opens the PR from the handed-off bundle and prints it", async () => {
    const { tracker, codeHost, startedBuildPath, handoffDirectory, root, output, run } = await ProgramScenarios.create([{ ...READY_ISSUE, status: "Building" }]);
    await StartedBuildFile.write(startedBuildPath, STARTED_BUILD);
    const handoff = root.buildHandoff(handoffDirectory);
    await handoff.write({ kind: "pull-request", branch: BRANCH, title: READY_ISSUE.title, decisionBrief: DECISION_BRIEF });

    await run(["build", "finish", "--started-build", startedBuildPath, "--handoff", handoffDirectory, "--agent-job-result", "success"]);

    assert.deepEqual(codeHost.openedPullRequests, [{ branch: BRANCH, title: READY_ISSUE.title, body: DECISION_BRIEF, branchSource: handoff.bundlePath }]);
    assert.equal(tracker.issue(READY_ISSUE.id).status, "In Review");
    assert.deepEqual(output.written, ["Built FAC-1 into PR #1: https://code-host.test/pull/1\n"]);
  });

  it("returns the Issue of a too-large Build to Backlog and prints it", async () => {
    const { tracker, codeHost, startedBuildPath, handoffDirectory, root, output, run } = await ProgramScenarios.create([{ ...READY_ISSUE, status: "Building" }]);
    await StartedBuildFile.write(startedBuildPath, STARTED_BUILD);
    await root.buildHandoff(handoffDirectory).write({ kind: "too-large", suggestedSplit: "1. Store kudos.\n2. Show kudos." });

    await run(["build", "finish", "--started-build", startedBuildPath, "--handoff", handoffDirectory, "--agent-job-result", "success"]);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
    assert.deepEqual(codeHost.openedPullRequests, []);
    assert.deepEqual(output.written, ["Returned FAC-1 to Backlog: too-large\n"]);
  });

  it("returns the Issue of a failed Build to Backlog with the agent's report and prints it", async () => {
    const { tracker, codeHost, startedBuildPath, handoffDirectory, root, output, run } = await ProgramScenarios.create([{ ...READY_ISSUE, status: "Building" }]);
    await StartedBuildFile.write(startedBuildPath, STARTED_BUILD);
    await root.buildHandoff(handoffDirectory).write({ kind: "failed", report: "The schema is missing." });

    await run(["build", "finish", "--started-build", startedBuildPath, "--handoff", handoffDirectory, "--agent-job-result", "success"]);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
    assert.ok(tracker.comments[0]?.body.includes("The schema is missing."));
    assert.deepEqual(codeHost.openedPullRequests, []);
    assert.deepEqual(output.written, ["Returned FAC-1 to Backlog: failed\n"]);
  });

  it("returns the Issue to Backlog instead of pushing when a directory stands in for the bundle", async () => {
    const { tracker, codeHost, startedBuildPath, handoffDirectory, root, output, run } = await ProgramScenarios.create([{ ...READY_ISSUE, status: "Building" }]);
    await StartedBuildFile.write(startedBuildPath, STARTED_BUILD);
    const handoff = root.buildHandoff(handoffDirectory);
    await handoff.write({ kind: "pull-request", branch: BRANCH, title: READY_ISSUE.title, decisionBrief: DECISION_BRIEF });
    await rm(handoff.bundlePath);
    await mkdir(handoff.bundlePath);

    await run(["build", "finish", "--started-build", startedBuildPath, "--handoff", handoffDirectory, "--agent-job-result", "success"]);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
    assert.ok(tracker.comments[0]?.body.includes("is not a regular file"));
    assert.deepEqual(codeHost.openedPullRequests, []);
    assert.deepEqual(output.written, ["Returned FAC-1 to Backlog: failed\n"]);
  });

  for (const agentJobResult of ["failure", "cancelled"]) {
    it(`returns the Issue to Backlog with needs-owner without reading the handoff after an agent job ${agentJobResult}`, async () => {
      const { tracker, codeHost, startedBuildPath, handoffDirectory, root, output, run } = await ProgramScenarios.create([{ ...READY_ISSUE, status: "Building" }]);
      await StartedBuildFile.write(startedBuildPath, STARTED_BUILD);
      await root.buildHandoff(handoffDirectory).write({ kind: "pull-request", branch: BRANCH, title: READY_ISSUE.title, decisionBrief: DECISION_BRIEF });

      await run(["build", "finish", "--started-build", startedBuildPath, "--handoff", handoffDirectory, "--agent-job-result", agentJobResult]);

      assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
      assert.deepEqual(tracker.addedLabels, [{ issueId: READY_ISSUE.id, label: "needs-owner" }]);
      assert.ok(tracker.comments[0]?.body.includes(`The agent job ended with result ${agentJobResult}`));
      assert.deepEqual(codeHost.openedPullRequests, []);
      assert.deepEqual(output.written, ["Returned FAC-1 to Backlog: failed\n"]);
    });
  }
});

describe("FactoryProgram gate start", () => {
  const inReviewIssue: Issue = { ...READY_ISSUE, status: "In Review" };

  it("records the started Gate of the PR once its checks passed and prints it", async () => {
    const { codeHost, startedGatePath, output, run } = await ProgramScenarios.create([inReviewIssue]);
    codeHost.setChecks(HEAD_SHA, { state: "passed", summary: "All 1 checks passed." });

    await run(["gate", "start", "--pull-request", "7", "--started-gate", startedGatePath]);

    const startedGate = await StartedGateFile.read(startedGatePath);
    assert.equal(startedGate.issue.identifier, "FAC-1");
    assert.equal(startedGate.headSha, HEAD_SHA);
    assert.deepEqual(output.written, [`Started the Gate of FAC-1 on PR #7 at ${HEAD_SHA}\n`]);
  });

  it("prints why it ignored the PR and records no started Gate", async () => {
    const { startedGatePath, output, run } = await ProgramScenarios.create([inReviewIssue]);

    await run(["gate", "start", "--pull-request", "7", "--started-gate", startedGatePath]);

    assert.deepEqual(output.written, ["Gate ignored PR #7: checks-pending\n"]);
    await assert.rejects(access(startedGatePath));
  });

  it("returns the Issue to Ready on failed checks, prints it and records no started Gate", async () => {
    const { tracker, codeHost, startedGatePath, output, run } = await ProgramScenarios.create([inReviewIssue]);
    codeHost.setChecks(HEAD_SHA, { state: "failed", summary: "The Project checks failed." });

    await run(["gate", "start", "--pull-request", "7", "--started-gate", startedGatePath]);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Ready");
    assert.deepEqual(output.written, ["Gate failed FAC-1 on its checks; returned it to Ready\n"]);
    await assert.rejects(access(startedGatePath));
  });

  it("escalates the last failed Gate round on its checks to the Owner and prints it", async () => {
    const { tracker, codeHost, startedGatePath, output, run } = await ProgramScenarios.create([inReviewIssue]);
    await EarlierGateRounds.seed(tracker, 2);
    codeHost.setChecks(HEAD_SHA, { state: "failed", summary: "The Project checks failed." });

    await run(["gate", "start", "--pull-request", "7", "--started-gate", startedGatePath]);

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
    assert.deepEqual(output.written, ["Gate failed FAC-1 on its checks for the last round; closed PR #7 and returned the Issue to Backlog for the Owner\n"]);
    await assert.rejects(access(startedGatePath));
  });
});

describe("FactoryProgram gate agent", () => {
  it("runs the ReviewabilityAgent on the started Gate and the PR head checkout, and hands off its result", async () => {
    const { reviewabilityHarness, startedGatePath, handoffDirectory, root, output, run } = await ProgramScenarios.create([]);
    await StartedGateFile.write(startedGatePath, STARTED_GATE);

    await run(["gate", "agent", "--started-gate", startedGatePath, "--pull-request-checkout", "/work/pull-request", "--handoff", handoffDirectory]);

    assert.ok(reviewabilityHarness.requests[0]?.prompt.includes(`## PR description\n\n${DECISION_BRIEF}`));
    assert.ok(reviewabilityHarness.requests[0]?.prompt.includes("## PR head checkout\n\n/work/pull-request"));
    assert.deepEqual(await root.gateHandoff(handoffDirectory).readResult(), { verdict: "pass" });
    assert.deepEqual(output.written, ["Handed off the Reviewability Check of FAC-1: pass\n"]);
  });
});

describe("FactoryProgram gate finish", () => {
  const inReviewIssue: Issue = { ...READY_ISSUE, status: "In Review" };

  class GateFinishScenarios {
    static async create() {
      const scenario = await ProgramScenarios.create([inReviewIssue]);
      await StartedGateFile.write(scenario.startedGatePath, STARTED_GATE);
      const finish = (agentJobResult: string) =>
        scenario.run(["gate", "finish", "--started-gate", scenario.startedGatePath, "--handoff", scenario.handoffDirectory, "--agent-job-result", agentJobResult]);
      return { ...scenario, handoff: scenario.root.gateHandoff(scenario.handoffDirectory), finish };
    }
  }

  it("passes the Gate on a handed-off pass and prints it", async () => {
    const { tracker, handoff, output, finish } = await GateFinishScenarios.create();
    await handoff.write({ verdict: "pass" });

    await finish("success");

    assert.equal(tracker.issue(READY_ISSUE.id).status, "In Review");
    assert.equal(RunComment.parse(tracker.comments[0]?.body ?? "")?.result, "succeeded");
    assert.deepEqual(output.written, [`Gate passed FAC-1 on PR #7 at ${HEAD_SHA}\n`]);
  });

  it("returns the Issue to Ready with the report on a handed-off fail and prints it", async () => {
    const { tracker, handoff, output, finish } = await GateFinishScenarios.create();
    await handoff.write({ verdict: "fail", report: "The PR description has no before and after." });

    await finish("success");

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Ready");
    assert.ok(tracker.comments[0]?.body.includes("The PR description has no before and after."));
    assert.deepEqual(output.written, ["Gate failed FAC-1 on PR #7; returned it to Ready\n"]);
  });

  it("escalates the last failed Gate round to the Owner on a handed-off fail and prints it", async () => {
    const { tracker, codeHost, handoff, output, finish } = await GateFinishScenarios.create();
    await EarlierGateRounds.seed(tracker, 2);
    await handoff.write({ verdict: "fail", report: "The PR description has no before and after." });

    await finish("success");

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Backlog");
    assert.deepEqual(codeHost.closedPullRequests, [7]);
    assert.deepEqual(output.written, ["Gate failed FAC-1 on PR #7 for the last round; closed the PR and returned the Issue to Backlog for the Owner\n"]);
  });

  it("records nothing and prints why when the PR's head moved since gate start", async () => {
    const { tracker, codeHost, handoff, output, finish } = await GateFinishScenarios.create();
    codeHost.addPullRequest({ ...PULL_REQUEST, headSha: "head-sha-2" });
    await handoff.write({ verdict: "fail", report: "The PR description has no before and after." });

    await finish("success");

    assert.equal(tracker.issue(READY_ISSUE.id).status, "In Review");
    assert.deepEqual(tracker.comments, []);
    assert.deepEqual(output.written, ["Gate of FAC-1 on PR #7 ignored: head-moved\n"]);
  });

  it("fails the Gate when the agent job succeeded but handed off nothing", async () => {
    const { tracker, finish } = await GateFinishScenarios.create();

    await finish("success");

    assert.equal(tracker.issue(READY_ISSUE.id).status, "Ready");
    assert.ok(tracker.comments[0]?.body.includes("handed off no Reviewability result"));
  });

  for (const agentJobResult of ["failure", "cancelled"]) {
    it(`fails the Gate without reading the handoff after an agent job ${agentJobResult}`, async () => {
      const { tracker, handoff, finish } = await GateFinishScenarios.create();
      await handoff.write({ verdict: "pass" });

      await finish(agentJobResult);

      assert.equal(tracker.issue(READY_ISSUE.id).status, "Ready");
      assert.ok(tracker.comments[0]?.body.includes(`The Reviewability Check did not complete: agent job ${agentJobResult}`));
    });
  }
});
