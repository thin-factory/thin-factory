import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { ProcessRunner, type ProcessOutcome } from "../../src/agent-run/process-runner.ts";
import { GithubWorkflowGenerator } from "../../src/entries/github-workflow-generator.ts";
import { HarnessStub } from "../support/harness-stub.ts";
import { GithubApiPreload, type GithubPreloadAnswers } from "../support/github-api-preload.ts";
import { LinearApiPreload, type LinearAnswers } from "../support/linear-api-preload.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

const THIN_FACTORY_EXECUTABLE = fileURLToPath(new URL("../../bin/thin-factory", import.meta.url));

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

const FAILING_EXIT_CODE = 3;

const TIMED_OUT_EXIT_CODE = 1;

const TEST_TIMEOUT_MILLISECONDS = 10_000;

const CONFIG_INVALID_EXIT_CODE = 1;

const HARNESS_NOT_FOUND_EXIT_CODE = 1;

const CONFIG_WITH_WRONG_TYPE = "caps: { max_building: one }\n";

const CONFIG_WITH_OWNER = "owners: [mohasarc]\n";

const CONFIG_WITH_TRACKER = "tracker: { provider: linear, team: KUD }\n";

const CONFIG_WITH_LINEAR_TRACKER_WITHOUT_TEAM = "tracker: { provider: linear }\n";

const CONFIG_WITH_GITHUB_TRACKER_AND_ISSUES_REPOSITORY = "tracker: { provider: github, project: acme/7, repository: acme/issues }\n";

const CONFIG_WITH_CODE_HOST = "code_host: { provider: github, repository: mohasarc/sandbox }\n";

const CONFIG_FOR_GATE = `${CONFIG_WITH_CODE_HOST}${CONFIG_WITH_TRACKER}`;

const PULL_REQUEST_HEAD_SHA = "6dcbd2575d7d97bf08b14409965af613a8f808f8";

const ONE_FAILED_GATE_ROUND = {
  "/repos/mohasarc/sandbox/pulls/57": { head: { sha: PULL_REQUEST_HEAD_SHA, ref: "thin-factory/KUD-42" } },
  [`/repos/mohasarc/sandbox/commits/${PULL_REQUEST_HEAD_SHA}/statuses?per_page=100`]: [],
  "/repos/mohasarc/sandbox/pulls/57/commits?per_page=100&page=1": [{ sha: "1111111111111111111111111111111111111111" }],
  "/repos/mohasarc/sandbox/commits/1111111111111111111111111111111111111111/statuses?per_page=100": [{ context: "thin-factory/gate", state: "failure" }],
};

const NO_ISSUES = { data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } };

const NOTHING_TO_FIX = { IssuesByStatus: NO_ISSUES, MovesIntoStatusSince: NO_ISSUES };

const ONE_ISSUE_TO_FIX = { ...NOTHING_TO_FIX, "IssuesByStatus:Needs Fix": { data: { issues: { nodes: [{ id: "id-KUD-42" }], pageInfo: { hasNextPage: false, endCursor: null } } } } };

const ONE_ISSUE = { data: { issues: { nodes: [{ id: "id-KUD-7" }], pageInfo: { hasNextPage: false, endCursor: null } } } };

const ONE_ISSUE_IN_TODO = { ...NOTHING_TO_FIX, "IssuesByStatus:Todo": ONE_ISSUE };

const CONFIG_WITH_CONTINUOUS_BUILDS = "build_strategy: continuous\n";

interface ThinFactoryExecutableRun {
  readonly workingDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
}

class ThinFactoryExecutable {
  static run(args: readonly string[], executableRun: ThinFactoryExecutableRun = { workingDirectory: tmpdir(), environment: process.env }): Promise<ProcessOutcome> {
    return new ProcessRunner().run({
      command: process.execPath,
      args: [THIN_FACTORY_EXECUTABLE, ...args],
      workingDirectory: executableRun.workingDirectory,
      environment: executableRun.environment,
    });
  }
}

describe("bin/thin-factory", () => {
  it("prints its usage on --help from any directory", async () => {
    const outcome = await ThinFactoryExecutable.run(["--help"]);

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.match(outcome.stdout, /^Usage: thin-factory\b/m);
  });
});

describe("bin/thin-factory route", () => {
  it("prints the Step a routed schedule selects", async () => {
    const outcome = await ThinFactoryExecutable.run(["route", "schedule", "--schedule", "triage"]);

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (triage) → triage\n");
  });

  it("prints no route for a schedule no Route names", async () => {
    const outcome = await ThinFactoryExecutable.run(["route", "schedule", "--schedule", "nightly"]);

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (nightly) → no route\n");
  });

  it("prints the Owner Decision for an Owner's comment on a Thin Factory PR", async () => {
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_OWNER);

    const outcome = await ThinFactoryExecutable.run(["route", "pr.comment", "--pr", "57", "--branch", "thin-factory/KUD-42", "--actor", "mohasarc"], {
      workingDirectory: projectDirectory,
      environment: process.env,
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event pr.comment (pr thin-factory/KUD-42, actor mohasarc) → owner-decision\n");
  });

  it("prints no route for an Owner's comment on another PR", async () => {
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_OWNER);

    const outcome = await ThinFactoryExecutable.run(["route", "pr.comment", "--pr", "58", "--branch", "feature/x", "--actor", "mohasarc"], {
      workingDirectory: projectDirectory,
      environment: process.env,
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event pr.comment (pr feature/x, actor mohasarc) → no route\n");
  });

  it("routes an opened Thin Factory PR to the Gate only when the Project lists no CI workflows", async () => {
    const withoutContinuousIntegration = await ConfiguredProject.withConfig("ci_workflows: []\n");
    const withContinuousIntegration = await ConfiguredProject.withConfig("ci_workflows: [CI]\n");
    const openedArgs = ["route", "pr.opened", "--pr", "57", "--branch", "thin-factory/KUD-42", "--author", "thin-factory-builder", "--actor", "thin-factory-builder"];

    const withoutOutcome = await ThinFactoryExecutable.run(openedArgs, { workingDirectory: withoutContinuousIntegration, environment: process.env });
    const withOutcome = await ThinFactoryExecutable.run(openedArgs, { workingDirectory: withContinuousIntegration, environment: process.env });

    assert.match(withoutOutcome.stdout, /→ gate\n$/, withoutOutcome.stderr);
    assert.match(withOutcome.stdout, /→ no route\n$/, withOutcome.stderr);
  });

  it("rejects a PR event missing a fact, naming its option", async () => {
    const outcome = await ThinFactoryExecutable.run(["route", "pr.comment", "--branch", "thin-factory/KUD-42"]);

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /--actor/);
    assert.equal(outcome.stdout, "");
  });

  it("rejects a --pr that is not a PR number", async () => {
    const outcome = await ThinFactoryExecutable.run(["route", "checks.completed", "--pr", "KUD-42", "--branch", "thin-factory/KUD-42", "--conclusion", "success"]);

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /--pr/);
    assert.equal(outcome.stdout, "");
  });

  it("selects from the Project config's routes instead of the default route table", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("routes:\n  - on: schedule\n    step: build\n    when: { schedule: nightly }\n");

    const outcome = await ThinFactoryExecutable.run(["route", "schedule", "--schedule", "nightly"], { workingDirectory: projectDirectory, environment: process.env });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (nightly) → build\n");
  });

  it("refuses an invalid Project config, naming the bad key, and prints no decision", async () => {
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_WRONG_TYPE);

    const outcome = await ThinFactoryExecutable.run(["route", "schedule", "--schedule", "triage"], { workingDirectory: projectDirectory, environment: process.env });

    assert.equal(outcome.exitCode, CONFIG_INVALID_EXIT_CODE);
    assert.match(outcome.stderr, /^config invalid: caps\.max_building: .*expected number/m);
    assert.equal(outcome.stdout, "");
  });

  it("rejects a schedule event without --schedule", async () => {
    const outcome = await ThinFactoryExecutable.run(["route", "schedule"]);

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /--schedule/);
  });
});

class GithubActionsRun {
  static readonly SCHEDULE_EVENT_PATH = fileURLToPath(new URL("../fixtures/github-events/schedule.json", import.meta.url));

  static readonly PULL_REQUEST_REVIEW_EVENT_PATH = fileURLToPath(new URL("../fixtures/github-events/pull-request-review.json", import.meta.url));

  static readonly REPOSITORY_AND_TOKEN = { GITHUB_REPOSITORY: "mohasarc/sandbox", GH_TOKEN: "github-token" };

  static async mergedPullRequestEventPath(): Promise<string> {
    const pullRequestEvent = JSON.parse(await readFile(fileURLToPath(new URL("../fixtures/github-events/pull-request.json", import.meta.url)), "utf8")) as { readonly pull_request: object };
    const mergedPullRequestEvent = { ...pullRequestEvent, action: "closed", pull_request: { ...pullRequestEvent.pull_request, state: "closed", merged: true } };
    const eventPath = path.join(await mkdtemp(path.join(tmpdir(), "thin-factory-github-event-")), "pull-request-merged.json");
    await writeFile(eventPath, JSON.stringify(mergedPullRequestEvent));
    return eventPath;
  }

  static async outputFile(): Promise<string> {
    const outputFile = path.join(await mkdtemp(path.join(tmpdir(), "thin-factory-github-output-")), "output");
    await writeFile(outputFile, "");
    return outputFile;
  }
}

class FixBuildAnswers {
  static claimingNeedsFixIssue(identifier: string): Readonly<Record<string, object>> {
    const needsFixIssue = { id: `id-${identifier}`, identifier, state: { name: "Needs Fix" }, labels: { nodes: [] }, inverseRelations: { nodes: [] }, children: { nodes: [] } };
    return {
      PickCandidates: { data: { issues: { nodes: [needsFixIssue] } } },
      WorkflowStates: { data: { workflowStates: { nodes: [{ id: "state-fixing" }] } } },
      MoveIssue: { data: { issueUpdate: { success: true } } },
    };
  }
}

class BuildAnswers {
  static claimingTodoIssues(...identifiers: readonly string[]): Readonly<Record<string, object>> {
    const todoIssues = identifiers.map((identifier) => ({ id: `id-${identifier}`, identifier, state: { name: "Todo" }, labels: { nodes: [] }, inverseRelations: { nodes: [] }, children: { nodes: [] } }));
    return {
      IssuesByStatus: NO_ISSUES,
      MovesIntoStatusSince: NO_ISSUES,
      PickCandidates: { data: { issues: { nodes: todoIssues } } },
      WorkflowStates: { data: { workflowStates: { nodes: [{ id: "state-in-progress" }] } } },
      MoveIssue: { data: { issueUpdate: { success: true } } },
    };
  }
}

class ProviderPreloads {
  static environmentOf(githubAnswers: GithubPreloadAnswers, linearAnswers: LinearAnswers): NodeJS.ProcessEnv {
    const githubPreload = GithubApiPreload.environmentOf(githubAnswers);
    const linearPreload = LinearApiPreload.environmentOf(linearAnswers);
    return {
      ...githubPreload,
      ...linearPreload,
      NODE_OPTIONS: `${githubPreload.NODE_OPTIONS ?? ""} ${linearPreload.NODE_OPTIONS ?? ""}`,
      LINEAR_API_KEY: "lin_api_key",
    };
  }
}

interface GateLinearFacts {
  readonly issueStatus?: string;
  readonly linearAnswers?: LinearAnswers;
}

class GateProviders {
  static environmentOf(githubAnswers: GithubPreloadAnswers, facts: GateLinearFacts = {}): NodeJS.ProcessEnv {
    const issueStatusAnswer = { IssueStatus: { data: { issue: { identifier: "KUD-42", state: { name: facts.issueStatus ?? "In Review" } } } } };
    const linearAnswers = { ...issueStatusAnswer, ...NOTHING_TO_FIX, ...facts.linearAnswers };
    return { ...ProviderPreloads.environmentOf(githubAnswers, linearAnswers), GH_TOKEN: "reviewer-token" };
  }
}

describe("bin/thin-factory entry github", () => {
  it("logs the decision for a schedule and writes the Steps it selects to GITHUB_OUTPUT", async () => {
    const projectDirectory = await ConfiguredProject.withoutConfig();
    const outputFile = await GithubActionsRun.outputFile();

    const outcome = await ThinFactoryExecutable.run(["entry", "github"], {
      workingDirectory: projectDirectory,
      environment: { ...process.env, ...GithubActionsRun.REPOSITORY_AND_TOKEN, GITHUB_EVENT_NAME: "schedule", GITHUB_EVENT_PATH: GithubActionsRun.SCHEDULE_EVENT_PATH, GITHUB_OUTPUT: outputFile },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (triage) → triage\n");
    assert.equal(await readFile(outputFile, "utf8"), 'steps=["triage"]\n');
  });

  it("logs no route for a native event it doesn't convert and writes an empty Step list", async () => {
    const projectDirectory = await ConfiguredProject.withoutConfig();
    const outputFile = await GithubActionsRun.outputFile();

    const outcome = await ThinFactoryExecutable.run(["entry", "github"], {
      workingDirectory: projectDirectory,
      environment: { ...process.env, ...GithubActionsRun.REPOSITORY_AND_TOKEN, GITHUB_EVENT_NAME: "release", GITHUB_EVENT_PATH: GithubActionsRun.SCHEDULE_EVENT_PATH, GITHUB_OUTPUT: outputFile },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event github release → no route\n");
    assert.equal(await readFile(outputFile, "utf8"), "steps=[]\n");
  });

  it("runs its matrix Step for the event it routes, stating that event, under routes without a dispatch row", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig("routes:\n  - on: schedule\n    step: triage\n    when: { schedule: triage }\n");

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GithubActionsRun.REPOSITORY_AND_TOKEN, GITHUB_EVENT_NAME: "schedule", GITHUB_EVENT_PATH: GithubActionsRun.SCHEDULE_EVENT_PATH, GITHUB_OUTPUT: await GithubActionsRun.outputFile() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (triage) → triage\n");
    assert.match(await harnessStub.recordedInput(), /^Thin Factory Event:\n- kind: schedule\n- schedule: triage$/m);
  });

  it("writes the build due to GITHUB_OUTPUT after a Triage run under the continuous build_strategy", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}${CONFIG_WITH_CONTINUOUS_BUILDS}`);
    const outputFile = await GithubActionsRun.outputFile();

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "triage"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...ProviderPreloads.environmentOf({}, ONE_ISSUE_IN_TODO),
        GITHUB_EVENT_NAME: "schedule",
        GITHUB_EVENT_PATH: GithubActionsRun.SCHEDULE_EVENT_PATH,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (triage) → triage\n");
    assert.equal(await readFile(outputFile, "utf8"), 'start_requests=[{"step":"build","buildStrategy":"continuous"}]\n');
  });

  it("states the Issue the Owner dispatched in the agent's prompt", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withoutConfig();
    const dispatchEventPath = path.join(projectDirectory, "workflow-dispatch.json");
    await writeFile(dispatchEventPath, JSON.stringify({ inputs: { step: "triage", issue: "KUD-7" } }));

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GithubActionsRun.REPOSITORY_AND_TOKEN, GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: dispatchEventPath, GITHUB_OUTPUT: await GithubActionsRun.outputFile() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (triage) → triage\n");
    assert.match(await harnessStub.recordedInput(), /^- issue: KUD-7$/m);
  });

  it("states the facts of the PR event it routes in the agent's prompt", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig("routes:\n  - on: pr.opened\n    step: triage\n    when: { pr.branch: 'thin-factory/*' }\n");
    const pullRequestEventPath = fileURLToPath(new URL("../fixtures/github-events/pull-request.json", import.meta.url));

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GithubActionsRun.REPOSITORY_AND_TOKEN, GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: pullRequestEventPath, GITHUB_OUTPUT: await GithubActionsRun.outputFile() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event pr.opened (pr thin-factory/KUD-42, author thin-factory-builder, actor thin-factory-builder) → triage\n");
    assert.match(await harnessStub.recordedInput(), /^- pullRequest\.branch: thin-factory\/KUD-42$/m);
  });

  it("skips the Gate for a CI completion on a head the Gate already judged after its CI finished", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_FOR_GATE}ci_workflows: [CI]\n`);
    const workflowRunEventPath = fileURLToPath(new URL("../fixtures/github-events/workflow-run.json", import.meta.url));
    const githubAnswers = {
      ...ONE_FAILED_GATE_ROUND,
      [`/repos/mohasarc/sandbox/actions/runs?head_sha=${PULL_REQUEST_HEAD_SHA}&per_page=100&page=1`]: {
        workflow_runs: [{ id: 1, name: "CI", status: "completed", conclusion: "success", created_at: "2026-12-02T09:00:00Z", updated_at: "2026-12-02T09:05:00Z" }],
      },
      [`/repos/mohasarc/sandbox/commits/${PULL_REQUEST_HEAD_SHA}/statuses?per_page=100`]: [{ context: "thin-factory/gate", state: "success", created_at: "2026-12-02T09:06:00Z" }],
    };

    const outputFile = await GithubActionsRun.outputFile();

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "gate"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        GITHUB_EVENT_NAME: "workflow_run",
        GITHUB_EVENT_PATH: workflowRunEventPath,
        GITHUB_OUTPUT: outputFile,
        ...GateProviders.environmentOf(githubAnswers, { linearAnswers: ONE_ISSUE_TO_FIX }),
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event checks.completed (pr thin-factory/KUD-42, conclusion success) → gate\ngate: skipped, 6dcbd25 already judged\n");
    await assert.rejects(harnessStub.recordedInput());
    assert.equal(await readFile(outputFile, "utf8"), "");
  });

  it("runs the Owner Decision for an Owner's comment on a Thin Factory PR, stating the PR number in the agent's prompt", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_OWNER}${CONFIG_WITH_TRACKER}`);
    const issueCommentEventPath = fileURLToPath(new URL("../fixtures/github-events/issue-comment.json", import.meta.url));
    const githubAnswers = { "/repos/mohasarc/sandbox/pulls/57": { head: { ref: "thin-factory/KUD-42", repo: { full_name: "mohasarc/sandbox" } } } };

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "owner-decision"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...ProviderPreloads.environmentOf(githubAnswers, NOTHING_TO_FIX),
        GITHUB_EVENT_NAME: "issue_comment",
        GITHUB_EVENT_PATH: issueCommentEventPath,
        GITHUB_OUTPUT: await GithubActionsRun.outputFile(),
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event pr.comment (pr thin-factory/KUD-42, actor mohasarc) → owner-decision\n");
    assert.match(await harnessStub.recordedInput(), /^- pullRequest\.number: 57$/m);
  });

  it("writes the fix due to GITHUB_OUTPUT after an Owner's change request leaves the PR's Issue in Needs Fix", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_OWNER}${CONFIG_WITH_TRACKER}`);
    const outputFile = await GithubActionsRun.outputFile();
    const linearAnswers = { ...ONE_ISSUE_TO_FIX, IssueStatus: { data: { issue: { identifier: "KUD-42", state: { name: "Needs Fix" } } } } };

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "owner-decision"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...ProviderPreloads.environmentOf({}, linearAnswers),
        GITHUB_EVENT_NAME: "pull_request_review",
        GITHUB_EVENT_PATH: GithubActionsRun.PULL_REQUEST_REVIEW_EVENT_PATH,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event pr.review (pr thin-factory/KUD-42, actor mohasarc, state changes_requested) → owner-decision\n");
    assert.equal(await readFile(outputFile, "utf8"), 'start_requests=[{"step":"fix","issue":"KUD-42"}]\n');
  });

  it("writes the fix due to GITHUB_OUTPUT after a Gate failure leaves the PR's Issue in Needs Fix", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_FOR_GATE}ci_workflows: [CI]\n`);
    const workflowRunEventPath = fileURLToPath(new URL("../fixtures/github-events/workflow-run.json", import.meta.url));
    const outputFile = await GithubActionsRun.outputFile();
    const githubAnswers = {
      ...ONE_FAILED_GATE_ROUND,
      [`/repos/mohasarc/sandbox/actions/runs?head_sha=${PULL_REQUEST_HEAD_SHA}&per_page=100&page=1`]: {
        workflow_runs: [{ id: 1, name: "CI", status: "completed", conclusion: "failure", created_at: "2026-12-02T09:00:00Z", updated_at: "2026-12-02T09:05:00Z" }],
      },
    };
    const issueStatusAnswers = [
      { data: { issue: { identifier: "KUD-42", state: { name: "In Review" } } } },
      { data: { issue: { identifier: "KUD-42", state: { name: "Needs Fix" } } } },
    ];

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "gate"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        GITHUB_EVENT_NAME: "workflow_run",
        GITHUB_EVENT_PATH: workflowRunEventPath,
        GITHUB_OUTPUT: outputFile,
        ...GateProviders.environmentOf(githubAnswers, { linearAnswers: { ...ONE_ISSUE_TO_FIX, IssueStatus: issueStatusAnswers } }),
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(await readFile(outputFile, "utf8"), 'start_requests=[{"step":"fix","issue":"KUD-42"}]\n');
  });

  it("writes no fix due to GITHUB_OUTPUT when max_fix_builds_per_day is reached or 0", async () => {
    const harnessStub = await HarnessStub.install(0);
    const moveIntoFixingNow = { history: { nodes: [{ createdAt: new Date().toISOString(), toState: { name: "Fixing" } }] } };
    const movesIntoFixing = { data: { issues: { nodes: [moveIntoFixingNow], pageInfo: { hasNextPage: false, endCursor: null } } } };
    const linearAnswers = { ...ONE_ISSUE_TO_FIX, MovesIntoStatusSince: movesIntoFixing, IssueStatus: { data: { issue: { identifier: "KUD-42", state: { name: "Needs Fix" } } } } };

    for (const fixCap of [1, 0]) {
      const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_OWNER}${CONFIG_WITH_TRACKER}caps: { max_fix_builds_per_day: ${String(fixCap)} }\n`);
      const outputFile = await GithubActionsRun.outputFile();

      const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "owner-decision"], {
        workingDirectory: projectDirectory,
        environment: {
          PATH: harnessStub.searchPath(),
          ...GithubActionsRun.REPOSITORY_AND_TOKEN,
          ...ProviderPreloads.environmentOf({}, linearAnswers),
          GITHUB_EVENT_NAME: "pull_request_review",
          GITHUB_EVENT_PATH: GithubActionsRun.PULL_REQUEST_REVIEW_EVENT_PATH,
          GITHUB_OUTPUT: outputFile,
        },
      });

      assert.equal(outcome.exitCode, 0, outcome.stderr);
      assert.equal(await readFile(outputFile, "utf8"), "", `max_fix_builds_per_day: ${String(fixCap)}`);
    }
  });

  it("writes the build due to GITHUB_OUTPUT after the Owner Decision on a merged PR under the continuous build_strategy, and none under scheduled", async () => {
    const mergedPullRequestEventPath = await GithubActionsRun.mergedPullRequestEventPath();
    const expectedOutputs = [
      { buildStrategy: "continuous", output: 'start_requests=[{"step":"build","buildStrategy":"continuous"}]\n' },
      { buildStrategy: "scheduled", output: "" },
    ];

    for (const { buildStrategy, output } of expectedOutputs) {
      const harnessStub = await HarnessStub.install(0);
      const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}build_strategy: ${buildStrategy}\n`);
      const outputFile = await GithubActionsRun.outputFile();

      const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "owner-decision"], {
        workingDirectory: projectDirectory,
        environment: {
          PATH: harnessStub.searchPath(),
          ...GithubActionsRun.REPOSITORY_AND_TOKEN,
          ...ProviderPreloads.environmentOf({}, ONE_ISSUE_IN_TODO),
          GITHUB_EVENT_NAME: "pull_request",
          GITHUB_EVENT_PATH: mergedPullRequestEventPath,
          GITHUB_OUTPUT: outputFile,
        },
      });

      assert.equal(outcome.exitCode, 0, outcome.stderr);
      assert.equal(outcome.stdout, "event pr.merged (pr thin-factory/KUD-42, author thin-factory-builder) → owner-decision\n");
      assert.equal(await readFile(outputFile, "utf8"), output, `build_strategy: ${buildStrategy}`);
    }
  });

  it("still writes the due fix to GITHUB_OUTPUT when the due Build check fails, and exits with 1 naming the failure", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_OWNER}${CONFIG_WITH_TRACKER}${CONFIG_WITH_CONTINUOUS_BUILDS}`);
    const outputFile = await GithubActionsRun.outputFile();
    const linearAnswers = {
      ...ONE_ISSUE_TO_FIX,
      "IssuesByStatus:Todo": { errors: [{ message: "Linear is down" }] },
      IssueStatus: { data: { issue: { identifier: "KUD-42", state: { name: "Needs Fix" } } } },
    };

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "owner-decision"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...ProviderPreloads.environmentOf({}, linearAnswers),
        GITHUB_EVENT_NAME: "pull_request_review",
        GITHUB_EVENT_PATH: GithubActionsRun.PULL_REQUEST_REVIEW_EVENT_PATH,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(outcome.exitCode, 1, outcome.stderr);
    assert.match(outcome.stderr, /^error: build due check failed: Linear answered .* with errors: Linear is down$/m);
    assert.equal(await readFile(outputFile, "utf8"), 'start_requests=[{"step":"fix","issue":"KUD-42"}]\n');
  });

  it("posts the waiting Status Line on the PR and writes no fix due when max_fix_builds_per_day is reached", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_OWNER}${CONFIG_FOR_GATE}caps: { max_fix_builds_per_day: 1 }\n`);
    const outputFile = await GithubActionsRun.outputFile();
    const requestLogPath = path.join(path.dirname(outputFile), "github-requests");
    await writeFile(requestLogPath, "");
    const moveIntoFixingNow = { history: { nodes: [{ createdAt: new Date().toISOString(), toState: { name: "Fixing" } }] } };
    const movesIntoFixing = { data: { issues: { nodes: [moveIntoFixingNow], pageInfo: { hasNextPage: false, endCursor: null } } } };
    const linearAnswers = { ...ONE_ISSUE_TO_FIX, MovesIntoStatusSince: movesIntoFixing, IssueStatus: { data: { issue: { identifier: "KUD-42", state: { name: "Needs Fix" } } } } };
    const githubAnswers = { "POST /repos/mohasarc/sandbox/issues/57/comments": { id: 1 } };

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "owner-decision"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...ProviderPreloads.environmentOf(githubAnswers, linearAnswers),
        ...GithubApiPreload.recordingTo(requestLogPath),
        GITHUB_EVENT_NAME: "pull_request_review",
        GITHUB_EVENT_PATH: GithubActionsRun.PULL_REQUEST_REVIEW_EVENT_PATH,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(await readFile(outputFile, "utf8"), "");
    assert.deepEqual(await GithubApiPreload.recordedRequests(requestLogPath), [
      {
        method: "POST",
        path: "/repos/mohasarc/sandbox/issues/57/comments",
        body: { body: "Thin Factory · Fix Build waiting: max_fix_builds_per_day reached (1/1), resumes after 00:00 UTC" },
      },
    ]);
  });

  it("writes the due fix and the due build to GITHUB_OUTPUT in one list after a Gate failure under the continuous build_strategy", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_FOR_GATE}${CONFIG_WITH_CONTINUOUS_BUILDS}ci_workflows: [CI]\n`);
    const workflowRunEventPath = fileURLToPath(new URL("../fixtures/github-events/workflow-run.json", import.meta.url));
    const outputFile = await GithubActionsRun.outputFile();
    const githubAnswers = {
      ...ONE_FAILED_GATE_ROUND,
      [`/repos/mohasarc/sandbox/actions/runs?head_sha=${PULL_REQUEST_HEAD_SHA}&per_page=100&page=1`]: {
        workflow_runs: [{ id: 1, name: "CI", status: "completed", conclusion: "failure", created_at: "2026-12-02T09:00:00Z", updated_at: "2026-12-02T09:05:00Z" }],
      },
    };
    const issueStatusAnswers = [
      { data: { issue: { identifier: "KUD-42", state: { name: "In Review" } } } },
      { data: { issue: { identifier: "KUD-42", state: { name: "Needs Fix" } } } },
    ];

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "gate"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        GITHUB_EVENT_NAME: "workflow_run",
        GITHUB_EVENT_PATH: workflowRunEventPath,
        GITHUB_OUTPUT: outputFile,
        ...GateProviders.environmentOf(githubAnswers, { linearAnswers: { ...ONE_ISSUE_TO_FIX, "IssuesByStatus:Todo": ONE_ISSUE, IssueStatus: issueStatusAnswers } }),
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(await readFile(outputFile, "utf8"), 'start_requests=[{"step":"fix","issue":"KUD-42"},{"step":"build","buildStrategy":"continuous"}]\n');
  });

  it("claims one Todo Issue per free Build slot on a build schedule and writes a build start request for each, without a build call", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2"] });
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}caps: { max_building: 2 }\n`);
    const scheduleEventPath = path.join(projectDirectory, "build-schedule.json");
    await writeFile(scheduleEventPath, JSON.stringify({ schedule: "0 * * * *" }));
    const outputFile = await GithubActionsRun.outputFile();

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "build"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...ProviderPreloads.environmentOf({}, BuildAnswers.claimingTodoIssues("KUD-1", "KUD-2")),
        GITHUB_EVENT_NAME: "schedule",
        GITHUB_EVENT_PATH: scheduleEventPath,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (build) → build\nbuild: claimed KUD-1, KUD-2\n");
    assert.equal(await readFile(outputFile, "utf8"), 'start_requests=[{"step":"build","issue":"KUD-1"},{"step":"build","issue":"KUD-2"}]\n');
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("writes a build start request for each Issue claimed before a claim fails, and exits with 1 naming the failed claim", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2"] });
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}caps: { max_building: 2 }\n`);
    const scheduleEventPath = path.join(projectDirectory, "build-schedule.json");
    await writeFile(scheduleEventPath, JSON.stringify({ schedule: "0 * * * *" }));
    const outputFile = await GithubActionsRun.outputFile();
    const secondClaimFailing = { MoveIssue: [{ data: { issueUpdate: { success: true } } }, { data: { issueUpdate: { success: false } } }] };

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "build"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...ProviderPreloads.environmentOf({}, { ...BuildAnswers.claimingTodoIssues("KUD-1", "KUD-2"), ...secondClaimFailing }),
        GITHUB_EVENT_NAME: "schedule",
        GITHUB_EVENT_PATH: scheduleEventPath,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(outcome.exitCode, 1, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (build) → build\nbuild: claimed KUD-1, failed to claim KUD-2: Linear did not move Issue id-KUD-2 to In Progress\n");
    assert.equal(await readFile(outputFile, "utf8"), 'start_requests=[{"step":"build","issue":"KUD-1"}]\n');
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("writes the build due to GITHUB_OUTPUT after the build call of a dispatched Build ends, failed or not, under the continuous build_strategy", async () => {
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}${CONFIG_WITH_CONTINUOUS_BUILDS}`);
    const dispatchEventPath = path.join(projectDirectory, "workflow-dispatch.json");
    await writeFile(dispatchEventPath, JSON.stringify({ inputs: { step: "build", issue: "KUD-42" } }));
    const inProgressIssue = { id: "id-KUD-42", identifier: "KUD-42", state: { name: "In Progress" }, labels: { nodes: [] }, inverseRelations: { nodes: [] }, children: { nodes: [] } };
    const linearAnswers = { ...ONE_ISSUE_IN_TODO, PickCandidates: { data: { issues: { nodes: [inProgressIssue] } } } };

    for (const buildExitCode of [0, FAILING_EXIT_CODE]) {
      const harnessStub = await HarnessStub.install(buildExitCode);
      const outputFile = await GithubActionsRun.outputFile();

      const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "build"], {
        workingDirectory: projectDirectory,
        environment: {
          PATH: harnessStub.searchPath(),
          ...GithubActionsRun.REPOSITORY_AND_TOKEN,
          ...ProviderPreloads.environmentOf({}, linearAnswers),
          GITHUB_EVENT_NAME: "workflow_dispatch",
          GITHUB_EVENT_PATH: dispatchEventPath,
          GITHUB_OUTPUT: outputFile,
        },
      });

      assert.equal(outcome.exitCode, buildExitCode, outcome.stderr);
      assert.match(await harnessStub.recordedInput(), /^Build call: build\n- claimed Issue: KUD-42$/m);
      assert.equal(await readFile(outputFile, "utf8"), 'start_requests=[{"step":"build","buildStrategy":"continuous"}]\n', `build call exit code ${String(buildExitCode)}`);
    }
  });

  it("idles a build run the continuous build_strategy started, without any agent call, once the config says scheduled", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1"] });
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}build_strategy: scheduled\n`);
    const dispatchEventPath = path.join(projectDirectory, "workflow-dispatch.json");
    await writeFile(dispatchEventPath, JSON.stringify({ inputs: { step: "build", issue: "", build_strategy: "continuous" } }));
    const outputFile = await GithubActionsRun.outputFile();

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "build"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...ProviderPreloads.environmentOf({}, BuildAnswers.claimingTodoIssues("KUD-1")),
        GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_EVENT_PATH: dispatchEventPath,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\nbuild: idle, build_strategy is scheduled\n");
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.equal(await readFile(outputFile, "utf8"), "");
  });

  it("names a failed PR lookup in one line, without a stack trace, and writes no Step list", async () => {
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_OWNER);
    const issueCommentEventPath = fileURLToPath(new URL("../fixtures/github-events/issue-comment.json", import.meta.url));
    const outputFile = await GithubActionsRun.outputFile();

    const outcome = await ThinFactoryExecutable.run(["entry", "github"], {
      workingDirectory: projectDirectory,
      environment: {
        ...GithubActionsRun.REPOSITORY_AND_TOKEN,
        ...GithubApiPreload.environmentOf({}),
        GITHUB_EVENT_NAME: "issue_comment",
        GITHUB_EVENT_PATH: issueCommentEventPath,
        GITHUB_OUTPUT: outputFile,
      },
    });

    assert.equal(outcome.exitCode, 1);
    assert.equal(outcome.stderr, "error: GitHub answered GET /repos/mohasarc/sandbox/pulls/57 with 404\n");
    assert.equal(await readFile(outputFile, "utf8"), "");
  });

  it("runs nothing when the event it routes doesn't select its matrix Step", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withoutConfig();
    const buildScheduleEventPath = path.join(projectDirectory, "build-schedule.json");
    await writeFile(buildScheduleEventPath, JSON.stringify({ schedule: "0 * * * *" }));

    const outcome = await ThinFactoryExecutable.run(["entry", "github", "--run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GithubActionsRun.REPOSITORY_AND_TOKEN, GITHUB_EVENT_NAME: "schedule", GITHUB_EVENT_PATH: buildScheduleEventPath, GITHUB_OUTPUT: await GithubActionsRun.outputFile() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event schedule (build) → build\n");
    await assert.rejects(harnessStub.recordedInput());
  });

  it("refuses to run outside GitHub Actions, naming the variable it lacks", async () => {
    const projectDirectory = await ConfiguredProject.withoutConfig();

    const outcome = await ThinFactoryExecutable.run(["entry", "github"], {
      workingDirectory: projectDirectory,
      environment: { GITHUB_EVENT_NAME: "schedule", GITHUB_EVENT_PATH: GithubActionsRun.SCHEDULE_EVENT_PATH },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /thin-factory entry github needs .*GITHUB_OUTPUT/);
    assert.match(outcome.stderr, /GITHUB_REPOSITORY/);
    assert.match(outcome.stderr, /GH_TOKEN/);
    assert.equal(outcome.stdout, "");
  });
});

describe("bin/thin-factory workflow github", () => {
  it("prints the thin-factory.yml generated from the Project config", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("thin_factory_version: v0.1.0\nschedules: { triage: '0 7 * * *' }\n");
    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    const outcome = await ThinFactoryExecutable.run(["workflow", "github"], { workingDirectory: projectDirectory, environment: process.env });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, GithubWorkflowGenerator.generate({ ...config, thinFactoryVersion: "v0.1.0" }));
  });

  it("refuses a Project config without thin_factory_version, naming the key", async () => {
    const projectDirectory = await ConfiguredProject.withoutConfig();

    const outcome = await ThinFactoryExecutable.run(["workflow", "github"], { workingDirectory: projectDirectory, environment: process.env });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /thin-factory workflow github needs thin_factory_version in \.thin-factory\/config\.yml/);
    assert.equal(outcome.stdout, "");
  });
});

describe("bin/thin-factory run", () => {
  it("runs the Triage agent with its Kit for a dispatch event and exits with the agent's exit code", async () => {
    const harnessStub = await HarnessStub.install(FAILING_EXIT_CODE);
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-project-"));

    const outcome = await ThinFactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.equal(outcome.exitCode, FAILING_EXIT_CODE, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (triage) → triage\n");
    const triageKit = path.join(THIN_FACTORY_DIRECTORY, "kits/triage/triage.md");
    assert.ok((await harnessStub.recordedInput()).includes(`. ${triageKit}\n`), "the prompt lists the Triage Kit");
  });

  it("prints the build due after a Triage run under the continuous build_strategy", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}${CONFIG_WITH_CONTINUOUS_BUILDS}`);

    const outcome = await ThinFactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf(ONE_ISSUE_IN_TODO) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (triage) → triage\nbuild due: thin-factory run build\n");
  });

  it("runs the Owner Decision agent with its Kit for the PR named by --pr", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);

    const outcome = await ThinFactoryExecutable.run(["run", "owner-decision", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf(NOTHING_TO_FIX) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (owner-decision) → owner-decision\n");
    const recordedInput = await harnessStub.recordedInput();
    const ownerDecisionKit = path.join(THIN_FACTORY_DIRECTORY, "kits/owner-decision/owner-decision.md");
    assert.ok(recordedInput.includes(`. ${ownerDecisionKit}\n`), "the prompt lists the Owner Decision Kit");
    assert.match(recordedInput, /^- pullRequestNumber: 57$/m);
  });

  it("prints the fix due after the Owner Decision agent leaves an Issue in Needs Fix", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);

    const outcome = await ThinFactoryExecutable.run(["run", "owner-decision", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf(ONE_ISSUE_TO_FIX) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (owner-decision) → owner-decision\nfix due: thin-factory run fix\n");
  });

  it("refuses to run the Owner Decision without a tracker, naming tracker, without calling an agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withoutConfig();

    const outcome = await ThinFactoryExecutable.run(["run", "owner-decision", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /owner-decision needs tracker$/m);
    await assert.rejects(harnessStub.recordedInput());
  });

  it("states the Issue named by --issue in the agent's prompt", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withoutConfig();

    const outcome = await ThinFactoryExecutable.run(["run", "triage", "--issue", "KUD-7"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.match(await harnessStub.recordedInput(), /^Thin Factory Event:\n- kind: dispatch\n- step: triage\n- issue: KUD-7$/m);
  });

  it("runs the agent on codex when the config selects it for the Step, with the prompt Claude Code receives", async () => {
    const claudeStub = await HarnessStub.install(0);
    const codexStub = await HarnessStub.installAs("codex", 0);
    const claudeProjectDirectory = await ConfiguredProject.withoutConfig();
    const codexProjectDirectory = await ConfiguredProject.withConfig("harness: { triage: { provider: codex } }\n");

    const claudeOutcome = await ThinFactoryExecutable.run(["run", "triage"], { workingDirectory: claudeProjectDirectory, environment: { PATH: claudeStub.searchPath() } });
    const codexOutcome = await ThinFactoryExecutable.run(["run", "triage"], { workingDirectory: codexProjectDirectory, environment: { PATH: codexStub.searchPath() } });

    assert.equal(claudeOutcome.exitCode, 0, claudeOutcome.stderr);
    assert.equal(codexOutcome.exitCode, 0, codexOutcome.stderr);
    assert.equal(await codexStub.recordedInput(), await claudeStub.recordedInput());
    assert.deepEqual((await codexStub.recordedArguments()).slice(0, 2), ["exec", "--dangerously-bypass-approvals-and-sandbox"]);
  });

  it("exits with 0 when the agent succeeds", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-project-"));

    const outcome = await ThinFactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
  });

  it("runs the Build pick call and logs why the Build idles when the agent picks nothing", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf({ IssuesByStatus: NO_ISSUES, MovesIntoStatusSince: NO_ISSUES }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\nbuild: idle, nothing picked\n");
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick$/m);
  });

  it("idles the Build at max_in_review before any agent call, naming the cap", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);
    const threeIssues = { data: { issues: { nodes: [{ id: "a" }, { id: "b" }, { id: "c" }], pageInfo: { hasNextPage: false, endCursor: null } } } };
    const linearAnswers = { IssuesByStatus: threeIssues, MovesIntoStatusSince: NO_ISSUES };

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf(linearAnswers) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\nbuild: idle, max_in_review reached (3/3)\n");
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });

  it("idles the Build at a max_building of 0 before any agent call, naming the cap", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-5"] });
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}caps: { max_building: 0 }\n`);

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf({ IssuesByStatus: NO_ISSUES, MovesIntoStatusSince: NO_ISSUES }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\nbuild: idle, max_building reached (0/0)\n");
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });

  it("claims and builds one Issue locally, whatever max_building allows", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-1", "KUD-2"] });
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}caps: { max_building: 2 }\n`);

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf(BuildAnswers.claimingTodoIssues("KUD-1", "KUD-2")) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\n");
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: KUD-1$/m);
  });

  it("refuses to run the Build without a tracker, naming tracker, without calling an agent", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withoutConfig();

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /build needs tracker$/m);
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });

  it("refuses to run the Build on a Linear tracker without LINEAR_API_KEY or tracker.team, naming both, without calling an agent", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_LINEAR_TRACKER_WITHOUT_TEAM);

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /build needs LINEAR_API_KEY, tracker\.team$/m);
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });

  it("refuses to run the Build with an empty LINEAR_API_KEY, as an unset Actions secret gives, without calling an agent", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "", ...LinearApiPreload.environmentOf({ IssuesByStatus: NO_ISSUES, MovesIntoStatusSince: NO_ISSUES }) },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /build needs LINEAR_API_KEY$/m);
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });

  it("runs only the build call for the In Progress Issue named by --issue", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);
    const inProgressIssue = { id: "id-KUD-42", identifier: "KUD-42", state: { name: "In Progress" }, labels: { nodes: [] }, inverseRelations: { nodes: [] }, children: { nodes: [] } };

    const outcome = await ThinFactoryExecutable.run(["run", "build", "--issue", "KUD-42"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf({ PickCandidates: { data: { issues: { nodes: [inProgressIssue] } } } }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\n");
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: KUD-42$/m);
  });

  it("idles the Build without any agent call when --issue names a Needs Fix Issue, leaving it to the fix Build", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);
    const linearAnswers = FixBuildAnswers.claimingNeedsFixIssue("KUD-7");

    const outcome = await ThinFactoryExecutable.run(["run", "build", "--issue", "KUD-7"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf(linearAnswers) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\nbuild: idle, KUD-7 not in Todo or In Progress (Needs Fix)\n");
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.equal(await harnessStub.recordedBuildInput(), undefined);
  });

  it("runs a fix Build, claiming the picked Needs Fix Issue and running the build call for it", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);
    const linearAnswers = { IssuesByStatus: NO_ISSUES, "IssuesByStatus:Needs Fix": ONE_ISSUE, MovesIntoStatusSince: NO_ISSUES, ...FixBuildAnswers.claimingNeedsFixIssue("KUD-7") };

    const outcome = await ThinFactoryExecutable.run(["run", "fix"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf(linearAnswers) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (fix) → fix\n");
    assert.match((await harnessStub.recordedPickInput()) ?? "", /^Build call: pick\n- picks from: Needs Fix$/m);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: KUD-7$/m);
  });

  it("prints no build due after a fix Build under the continuous build_strategy", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}${CONFIG_WITH_CONTINUOUS_BUILDS}`);
    const linearAnswers = { ...ONE_ISSUE_IN_TODO, "IssuesByStatus:Needs Fix": ONE_ISSUE, ...FixBuildAnswers.claimingNeedsFixIssue("KUD-7") };

    const outcome = await ThinFactoryExecutable.run(["run", "fix"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf(linearAnswers) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (fix) → fix\n");
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: KUD-7$/m);
  });

  it("logs why the fix Build idles when the agent picks nothing", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);

    const outcome = await ThinFactoryExecutable.run(["run", "fix"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf({ IssuesByStatus: NO_ISSUES, "IssuesByStatus:Needs Fix": ONE_ISSUE, MovesIntoStatusSince: NO_ISSUES }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (fix) → fix\nfix: idle, nothing picked\n");
  });

  it("idles the fix Build without any agent call when no Issue is in Needs Fix or Fixing", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_TRACKER);

    const outcome = await ThinFactoryExecutable.run(["run", "fix"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf({ IssuesByStatus: NO_ISSUES, MovesIntoStatusSince: NO_ISSUES }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (fix) → fix\nfix: idle, nothing in Needs Fix or Fixing\n");
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });

  it("idles the fix Build at max_fix_builds_per_day before any agent call, naming the cap", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["KUD-7"] });
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_WITH_TRACKER}caps: { max_fix_builds_per_day: 1 }\n`);
    const moveIntoFixingNow = { history: { nodes: [{ createdAt: new Date().toISOString(), toState: { name: "Fixing" } }] } };
    const movesIntoFixing = { data: { issues: { nodes: [moveIntoFixingNow], pageInfo: { hasNextPage: false, endCursor: null } } } };

    const outcome = await ThinFactoryExecutable.run(["run", "fix"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), LINEAR_API_KEY: "lin_api_key", ...LinearApiPreload.environmentOf({ IssuesByStatus: NO_ISSUES, MovesIntoStatusSince: movesIntoFixing }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (fix) → fix\nfix: idle, max_fix_builds_per_day reached (1/1)\n");
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });

  it("refuses to run the fix Build on a Linear tracker without LINEAR_API_KEY or tracker.team, naming both, without calling an agent", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_LINEAR_TRACKER_WITHOUT_TEAM);

    const outcome = await ThinFactoryExecutable.run(["run", "fix"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /fix needs LINEAR_API_KEY, tracker\.team$/m);
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });

  it("runs the Gate for the PR named by --pr, stating its round counted from GitHub in the agent's prompt", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_FOR_GATE);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf(ONE_FAILED_GATE_ROUND) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (gate) → gate\n");
    assert.match(await harnessStub.recordedInput(), /^- pullRequestNumber: 57$/m);
    assert.match(await harnessStub.recordedInput(), /^Gate round: 2 of 3 \(normal\)$/m);
  });

  it("prints the fix due after the Gate agent leaves an Issue in Needs Fix", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_FOR_GATE);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf(ONE_FAILED_GATE_ROUND, { linearAnswers: ONE_ISSUE_TO_FIX }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (gate) → gate\nfix due: thin-factory run fix\n");
  });

  it("prints the fix due after a failed Gate agent, exiting with the agent's exit code", async () => {
    const harnessStub = await HarnessStub.install(FAILING_EXIT_CODE);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_FOR_GATE);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf(ONE_FAILED_GATE_ROUND, { linearAnswers: ONE_ISSUE_TO_FIX }) },
    });

    assert.equal(outcome.exitCode, FAILING_EXIT_CODE, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (gate) → gate\nfix due: thin-factory run fix\n");
  });

  it("prints no fix due when the Gate skips without calling its agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_FOR_GATE);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf(ONE_FAILED_GATE_ROUND, { issueStatus: "In Progress", linearAnswers: ONE_ISSUE_TO_FIX }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (gate) → gate\ngate: skipped, KUD-42 is In Progress, not In Review\n");
  });

  it("prints the build due after the Gate agent under the continuous build_strategy, and none when the Gate skips without calling its agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_FOR_GATE}${CONFIG_WITH_CONTINUOUS_BUILDS}`);

    const judgedOutcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf(ONE_FAILED_GATE_ROUND, { linearAnswers: ONE_ISSUE_IN_TODO }) },
    });
    const skippedOutcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf(ONE_FAILED_GATE_ROUND, { issueStatus: "In Progress", linearAnswers: ONE_ISSUE_IN_TODO }) },
    });

    assert.equal(judgedOutcome.exitCode, 0, judgedOutcome.stderr);
    assert.equal(judgedOutcome.stdout, "event dispatch (gate) → gate\nbuild due: thin-factory run build\n");
    assert.equal(skippedOutcome.exitCode, 0, skippedOutcome.stderr);
    assert.equal(skippedOutcome.stdout, "event dispatch (gate) → gate\ngate: skipped, KUD-42 is In Progress, not In Review\n");
  });

  it("waits without calling an agent while a CI workflow the Project lists hasn't finished on the PR head", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(`${CONFIG_FOR_GATE}ci_workflows: [CI, E2E]\n`);
    const githubAnswers = {
      ...ONE_FAILED_GATE_ROUND,
      [`/repos/mohasarc/sandbox/actions/runs?head_sha=${PULL_REQUEST_HEAD_SHA}&per_page=100&page=1`]: {
        workflow_runs: [{ id: 1, name: "CI", status: "completed", conclusion: "success", created_at: "2026-12-02T09:00:00Z", updated_at: "2026-12-02T09:05:00Z" }],
      },
    };

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf(githubAnswers) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (gate) → gate\ngate: waiting, CI not finished on 6dcbd25 (E2E)\n");
    await assert.rejects(harnessStub.recordedInput());
  });

  it("skips the Gate without counting rounds or calling an agent while the PR's Issue isn't In Review", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_FOR_GATE);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf(ONE_FAILED_GATE_ROUND, { issueStatus: "In Progress" }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (gate) → gate\ngate: skipped, KUD-42 is In Progress, not In Review\n");
    await assert.rejects(harnessStub.recordedInput());
  });

  it("names a failed Provider read in one line, without a stack trace or an agent call", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_FOR_GATE);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), ...GateProviders.environmentOf({}) },
    });

    assert.equal(outcome.exitCode, 1);
    assert.equal(outcome.stderr, "error: GitHub answered GET /repos/mohasarc/sandbox/pulls/57 with 404\n");
    await assert.rejects(harnessStub.recordedInput());
  });

  it("refuses to run the Gate without GH_TOKEN, code_host.repository or a tracker, naming each, without calling an agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withoutConfig();

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /gate needs GH_TOKEN, code_host\.repository, tracker$/m);
    await assert.rejects(harnessStub.recordedInput());
  });

  it("refuses to run the Gate on a Linear tracker without GH_TOKEN, code_host.repository, LINEAR_API_KEY or tracker.team, naming each, without calling an agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_LINEAR_TRACKER_WITHOUT_TEAM);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /gate needs GH_TOKEN, code_host\.repository, LINEAR_API_KEY, tracker\.team$/m);
    await assert.rejects(harnessStub.recordedInput());
  });

  it("refuses to run the Gate on a GitHub tracker without GH_TOKEN or code_host.repository, naming GH_TOKEN once, without calling an agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_GITHUB_TRACKER_AND_ISSUES_REPOSITORY);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /gate needs GH_TOKEN, code_host\.repository$/m);
    await assert.rejects(harnessStub.recordedInput());
  });

  it("refuses to run the Gate with an empty GH_TOKEN, as a missing Reviewer secret gives, without calling an agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_CODE_HOST);

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), GH_TOKEN: "" },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /GH_TOKEN/);
    await assert.rejects(harnessStub.recordedInput());
  });

  it("shows the agent's output, so a failed run names its cause", async () => {
    const harnessStub = await HarnessStub.installFailing(FAILING_EXIT_CODE, "Invalid API key");
    const projectDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-project-"));

    const outcome = await ThinFactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.equal(outcome.exitCode, FAILING_EXIT_CODE);
    assert.match(outcome.stderr, /Invalid API key/);
  });

  it("names a Harness executable missing from PATH in one line", async () => {
    const emptyDirectory = await mkdtemp(path.join(tmpdir(), "thin-factory-empty-path-"));
    const projectDirectory = await ConfiguredProject.withoutConfig();

    const outcome = await ThinFactoryExecutable.run(["run", "triage"], { workingDirectory: projectDirectory, environment: { PATH: emptyDirectory } });

    assert.equal(outcome.exitCode, HARNESS_NOT_FOUND_EXIT_CODE);
    assert.equal(outcome.stderr, "error: claude not found on PATH\n");
  });

  it("exits with 1 when the agent runs past the Project's agent_timeout_minutes", { timeout: TEST_TIMEOUT_MILLISECONDS }, async () => {
    const harnessStub = await HarnessStub.installHanging();
    const projectDirectory = await ConfiguredProject.withConfig("agent_timeout_minutes: 0.02\n");

    const outcome = await ThinFactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.equal(outcome.exitCode, TIMED_OUT_EXIT_CODE, outcome.stderr);
  });

  it("runs only the Steps the Project config's routes select", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig("routes:\n  - on: schedule\n    step: triage\n    when: { schedule: triage }\n");

    const outcome = await ThinFactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (triage) → no route\n");
    await assert.rejects(harnessStub.recordedInput());
  });

  it("refuses an invalid Project config, naming the bad key, without calling an agent", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_WRONG_TYPE);

    const outcome = await ThinFactoryExecutable.run(["run", "triage"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.equal(outcome.exitCode, CONFIG_INVALID_EXIT_CODE);
    assert.match(outcome.stderr, /^config invalid: caps\.max_building: .*expected number/m);
    assert.equal(outcome.stdout, "");
    await assert.rejects(harnessStub.recordedInput());
  });
});

const CONFIG_WITH_GITHUB_TRACKER = "tracker: { provider: github, project: mohasarc/7 }\ncode_host: { provider: github, repository: mohasarc/sandbox }\n";

const NO_PROJECT_ITEMS = { data: { organization: { projectV2: { items: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } } };

class GithubTrackerAnswers {
  static pickCandidate(number: number, status: string): object {
    const projectItem = { project: { number: 7, owner: { login: "mohasarc" } }, fieldValueByName: { name: status } };
    const issue = { id: `I_${String(number)}`, number, labels: { nodes: [] }, blockedBy: { nodes: [] }, subIssues: { totalCount: 0 }, projectItems: { nodes: [projectItem] } };
    return { data: { repository: { issue } } };
  }

  static issueStatus(status: string): object {
    const projectItem = { project: { number: 7, owner: { login: "mohasarc" } }, fieldValueByName: { name: status } };
    return { data: { repository: { issue: { projectItems: { nodes: [projectItem] } } } } };
  }

  static claimingTodoIssue(number: number): GithubPreloadAnswers {
    return {
      "graphql:ProjectItems": NO_PROJECT_ITEMS,
      "graphql:StatusMovesSince": NO_PROJECT_ITEMS,
      [`graphql:PickCandidate:${String(number)}`]: GithubTrackerAnswers.pickCandidate(number, "Todo"),
      "graphql:ClaimTarget": {
        data: {
          organization: { projectV2: { id: "PVT_7", field: { id: "PVTSSF_status", options: [{ id: "opt-todo", name: "Todo" }, { id: "opt-in-progress", name: "In Progress" }] } } },
          node: { projectItems: { nodes: [{ id: `PVTI_${String(number)}`, project: { id: "PVT_7" } }] } },
        },
      },
      "graphql:MoveIssue": { data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: `PVTI_${String(number)}` } } } },
    };
  }
}

describe("bin/thin-factory run on a GitHub tracker", () => {
  it("runs only the build call for the In Progress Issue named by --issue", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_GITHUB_TRACKER);

    const outcome = await ThinFactoryExecutable.run(["run", "build", "--issue", "42"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), GH_TOKEN: "builder-token", ...GithubApiPreload.environmentOf({ "graphql:PickCandidate:42": GithubTrackerAnswers.pickCandidate(42, "In Progress") }) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\n");
    assert.equal(await harnessStub.recordedPickInput(), undefined);
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: 42$/m);
  });

  it("claims the picked Todo Issue into In Progress on the Project after the pick call, and runs the build call for it", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: ["42"] });
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_GITHUB_TRACKER);
    const requestLogPath = path.join(await mkdtemp(path.join(tmpdir(), "thin-factory-github-requests-")), "github-requests");
    await writeFile(requestLogPath, "");

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: {
        PATH: harnessStub.searchPath(),
        GH_TOKEN: "builder-token",
        ...GithubApiPreload.environmentOf(GithubTrackerAnswers.claimingTodoIssue(42)),
        ...GithubApiPreload.recordingTo(requestLogPath),
      },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (build) → build\n");
    assert.match((await harnessStub.recordedBuildInput()) ?? "", /^Build call: build\n- claimed Issue: 42$/m);
    const statusMoves = (await GithubApiPreload.recordedRequests(requestLogPath))
      .map((request) => request.body as { readonly query?: string; readonly variables?: object })
      .filter((body) => body.query?.includes("updateProjectV2ItemFieldValue") === true);
    assert.deepEqual(
      statusMoves.map((body) => body.variables),
      [{ projectId: "PVT_7", itemId: "PVTI_42", fieldId: "PVTSSF_status", optionId: "opt-in-progress" }],
    );
  });

  it("skips the Gate without calling an agent while the PR's Issue is Todo on the Project", async () => {
    const harnessStub = await HarnessStub.install(0);
    const projectDirectory = await ConfiguredProject.withConfig(CONFIG_WITH_GITHUB_TRACKER);
    const githubAnswers = {
      ...ONE_FAILED_GATE_ROUND,
      "/repos/mohasarc/sandbox/pulls/57": { head: { sha: PULL_REQUEST_HEAD_SHA, ref: "thin-factory/42" } },
      "graphql:IssueStatus:42": GithubTrackerAnswers.issueStatus("Todo"),
    };

    const outcome = await ThinFactoryExecutable.run(["run", "gate", "--pr", "57"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath(), GH_TOKEN: "reviewer-token", ...GithubApiPreload.environmentOf(githubAnswers) },
    });

    assert.equal(outcome.exitCode, 0, outcome.stderr);
    assert.equal(outcome.stdout, "event dispatch (gate) → gate\ngate: skipped, 42 is Todo, not In Review\n");
    await assert.rejects(harnessStub.recordedInput());
  });

  it("refuses to run the Build without GH_TOKEN or tracker.project, naming both, without calling an agent", async () => {
    const harnessStub = await HarnessStub.installPicking({ picked: [] });
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: github }\ncode_host: { provider: github, repository: mohasarc/sandbox }\n");

    const outcome = await ThinFactoryExecutable.run(["run", "build"], {
      workingDirectory: projectDirectory,
      environment: { PATH: harnessStub.searchPath() },
    });

    assert.notEqual(outcome.exitCode, 0);
    assert.match(outcome.stderr, /build needs GH_TOKEN, tracker\.project$/m);
    assert.equal(await harnessStub.recordedPickInput(), undefined);
  });
});
