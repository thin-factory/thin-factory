import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { GithubGuardClient } from "../../../src/code-host/github/github-guard-client.ts";
import { GithubPullRequestHeadReader } from "../../../src/code-host/github/github-pull-request-head-reader.ts";
import { GithubApiStub, type GithubAnswers } from "../../support/github-api-stub.ts";

const HEAD_SHA = "6dcbd2575d7d97bf08b14409965af613a8f808f8";

const PULL_REQUEST_PATH = "/repos/mohasarc/sandbox/pulls/57";

const RUNS_PATH = `/repos/mohasarc/sandbox/actions/runs?head_sha=${HEAD_SHA}&per_page=100&page=1`;

const STATUSES_PATH = `/repos/mohasarc/sandbox/commits/${HEAD_SHA}/statuses?per_page=100`;

const RUN_PAGE_SIZE = 100;

interface WorkflowRun {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface GateStatus {
  readonly state: string;
  readonly created_at: string;
  readonly context?: string;
}

class HeadAnswers {
  private static readonly FIRST_RUN_CREATED_AT = Date.parse("2026-12-02T09:00:00Z");

  private static readonly RUN_SPACING_MILLISECONDS = 60_000;

  private static readonly RUN_DURATION_MILLISECONDS = 30_000;

  static async pullRequest(): Promise<unknown> {
    return JSON.parse(await readFile(new URL("../../fixtures/github-api/pull-request.json", import.meta.url), "utf8"));
  }

  static async fixtureRuns(): Promise<readonly WorkflowRun[]> {
    const fixture = JSON.parse(await readFile(new URL("../../fixtures/github-api/workflow-runs.json", import.meta.url), "utf8")) as { readonly workflow_runs: readonly WorkflowRun[] };
    return fixture.workflow_runs;
  }

  static run(id: number, name: string, status: string, conclusion: string | null): WorkflowRun {
    const createdAt = new Date(HeadAnswers.FIRST_RUN_CREATED_AT + id * HeadAnswers.RUN_SPACING_MILLISECONDS);
    const updatedAt = new Date(createdAt.getTime() + HeadAnswers.RUN_DURATION_MILLISECONDS);
    return { id, name, status, conclusion, created_at: createdAt.toISOString(), updated_at: updatedAt.toISOString() };
  }

  static async readerAnswering(answers: GithubAnswers): Promise<{ readonly reader: GithubPullRequestHeadReader; readonly githubApi: GithubApiStub }> {
    const githubApi = GithubApiStub.answering({ [PULL_REQUEST_PATH]: await HeadAnswers.pullRequest(), ...answers });
    const client = new GithubGuardClient({ repository: "mohasarc/sandbox", token: "reviewer-token", fetchImplementation: githubApi.fetch });
    return { reader: new GithubPullRequestHeadReader(client), githubApi };
  }

  static withRuns(workflowRuns: readonly WorkflowRun[], gateStatuses: readonly GateStatus[] = []): GithubAnswers {
    const statuses = gateStatuses.map((gateStatus) => ({ context: "thin-factory/gate", description: "", ...gateStatus }));
    return { [RUNS_PATH]: { total_count: workflowRuns.length, workflow_runs: workflowRuns }, [STATUSES_PATH]: statuses };
  }
}

describe("GithubPullRequestHeadReader.read", () => {
  it("reads the PR's head and names each listed workflow whose latest run on it is still running", async () => {
    const { reader, githubApi } = await HeadAnswers.readerAnswering(HeadAnswers.withRuns(await HeadAnswers.fixtureRuns()));

    const head = await reader.read(57, ["CI", "E2E"]);

    assert.deepEqual(head, { sha: HEAD_SHA, branch: "thin-factory/KUD-42", unfinishedWorkflows: ["E2E"], hasGateResultAfterChecks: false });
    assert.deepEqual(
      githubApi.requests.map((request) => request.url),
      [`${GithubApiStub.API_URL}${PULL_REQUEST_PATH}`, `${GithubApiStub.API_URL}${RUNS_PATH}`],
    );
  });

  it("reads no workflow runs when the Project lists none", async () => {
    const { reader, githubApi } = await HeadAnswers.readerAnswering({ [STATUSES_PATH]: [] });

    assert.deepEqual(await reader.read(57, []), { sha: HEAD_SHA, branch: "thin-factory/KUD-42", unfinishedWorkflows: [], hasGateResultAfterChecks: false });
    assert.deepEqual(
      githubApi.requests.map((request) => request.url),
      [`${GithubApiStub.API_URL}${PULL_REQUEST_PATH}`, `${GithubApiStub.API_URL}${STATUSES_PATH}`],
    );
  });

  it("names a listed workflow with no run on the head yet", async () => {
    const { reader } = await HeadAnswers.readerAnswering(HeadAnswers.withRuns([HeadAnswers.run(1, "CI", "completed", "success")]));

    assert.deepEqual((await reader.read(57, ["CI", "E2E"])).unfinishedWorkflows, ["E2E"]);
  });

  it("names a listed workflow whose latest run was cancelled, as not finished", async () => {
    const { reader } = await HeadAnswers.readerAnswering(
      HeadAnswers.withRuns([HeadAnswers.run(1, "CI", "completed", "success"), HeadAnswers.run(2, "CI", "completed", "cancelled")]),
    );

    assert.deepEqual((await reader.read(57, ["CI"])).unfinishedWorkflows, ["CI"]);
  });

  it("names a listed workflow while any of its runs on the head is running, as a push and a PR run of it give", async () => {
    const { reader } = await HeadAnswers.readerAnswering(
      HeadAnswers.withRuns([HeadAnswers.run(1, "CI", "in_progress", null), HeadAnswers.run(2, "CI", "completed", "success")]),
    );

    assert.deepEqual((await reader.read(57, ["CI"])).unfinishedWorkflows, ["CI"]);
  });

  it("names none once every listed workflow completed, failed runs included, ignoring unlisted ones", async () => {
    const { reader } = await HeadAnswers.readerAnswering(
      HeadAnswers.withRuns([HeadAnswers.run(1, "CI", "completed", "failure"), HeadAnswers.run(2, "E2E", "completed", "success"), HeadAnswers.run(3, "Lint", "in_progress", null)]),
    );

    assert.deepEqual((await reader.read(57, ["CI", "E2E"])).unfinishedWorkflows, []);
  });

  it("reads every page of the head's workflow runs", async () => {
    const fullPage = Array.from({ length: RUN_PAGE_SIZE }, (_run, index) => HeadAnswers.run(index, "Lint", "completed", "success"));
    const { reader } = await HeadAnswers.readerAnswering({
      [RUNS_PATH]: { total_count: RUN_PAGE_SIZE + 1, workflow_runs: fullPage },
      [RUNS_PATH.replace("&page=1", "&page=2")]: { total_count: RUN_PAGE_SIZE + 1, workflow_runs: [HeadAnswers.run(1, "E2E", "queued", null)] },
    });

    assert.deepEqual((await reader.read(57, ["E2E"])).unfinishedWorkflows, ["E2E"]);
  });

  it("tells a thin-factory/gate success or failure set on the head after its listed CI last finished", async () => {
    const runs = [HeadAnswers.run(1, "CI", "completed", "success")];
    const passed = await HeadAnswers.readerAnswering(HeadAnswers.withRuns(runs, [{ state: "success", created_at: "2026-12-02T09:05:00Z" }]));
    const failed = await HeadAnswers.readerAnswering(HeadAnswers.withRuns(runs, [{ state: "failure", created_at: "2026-12-02T09:05:00Z" }]));

    assert.equal((await passed.reader.read(57, ["CI"])).hasGateResultAfterChecks, true);
    assert.equal((await failed.reader.read(57, ["CI"])).hasGateResultAfterChecks, true);
  });

  it("ignores a thin-factory/gate result set before a re-run of the listed CI finished, a conflict's error and other contexts", async () => {
    const runs = [HeadAnswers.run(1, "CI", "completed", "success")];
    const gateStatuses = [
      { state: "failure", created_at: "2026-12-02T09:01:00Z" },
      { state: "error", created_at: "2026-12-02T09:05:00Z" },
      { state: "success", created_at: "2026-12-02T09:05:00Z", context: "ci/build" },
    ];
    const { reader } = await HeadAnswers.readerAnswering(HeadAnswers.withRuns(runs, gateStatuses));

    assert.equal((await reader.read(57, ["CI"])).hasGateResultAfterChecks, false);
  });

  it("tells any thin-factory/gate success or failure on the head when the Project lists no CI workflows", async () => {
    const { reader } = await HeadAnswers.readerAnswering({
      [STATUSES_PATH]: [{ context: "thin-factory/gate", state: "failure", description: "", created_at: "2026-12-02T09:05:00Z" }],
    });

    assert.equal((await reader.read(57, [])).hasGateResultAfterChecks, true);
  });
});
