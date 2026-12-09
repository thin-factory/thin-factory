import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { GithubGateRoundReader } from "../../../src/code-host/github/github-gate-round-reader.ts";
import { GithubGuardClient } from "../../../src/code-host/github/github-guard-client.ts";
import { GithubApiStub, type GithubAnswers } from "../../support/github-api-stub.ts";

const COMMITS_PATH = "/repos/mohasarc/sandbox/pulls/57/commits?per_page=100&page=1";

const UNAUTHORIZED_STATUS = 401;

const COMMIT_PAGE_SIZE = 100;

interface CommitStatus {
  readonly context: string;
  readonly state: string;
}

class GateRoundAnswers {
  static async commits(): Promise<readonly { readonly sha: string }[]> {
    return JSON.parse(await readFile(new URL("../../fixtures/github-api/pull-request-commits.json", import.meta.url), "utf8")) as { readonly sha: string }[];
  }

  static statusPathOf(sha: string): string {
    return `/repos/mohasarc/sandbox/commits/${sha}/statuses?per_page=100`;
  }

  static statusList(statuses: readonly CommitStatus[]): object[] {
    return statuses.map((status) => ({ ...status, description: "", created_at: "2026-12-02T09:00:00Z" }));
  }

  static async withStatuses(statusesPerCommit: readonly (readonly CommitStatus[])[]): Promise<GithubAnswers> {
    const commits = await GateRoundAnswers.commits();
    const statusAnswers = commits.map((commit, index): [string, object] => [GateRoundAnswers.statusPathOf(commit.sha), GateRoundAnswers.statusList(statusesPerCommit[index] ?? [])]);
    return { [COMMITS_PATH]: commits, ...Object.fromEntries(statusAnswers) };
  }
}

class GateRoundReaders {
  static of(githubApi: GithubApiStub): GithubGateRoundReader {
    return new GithubGateRoundReader(new GithubGuardClient({ repository: "mohasarc/sandbox", token: "reviewer-token", fetchImplementation: githubApi.fetch }));
  }
}

describe("GithubGateRoundReader.countFailedRounds", () => {
  it("counts the PR's commits whose thin-factory/gate status is failure, reading GitHub with the token", async () => {
    const githubApi = GithubApiStub.answering(
      await GateRoundAnswers.withStatuses([
        [{ context: "thin-factory/gate", state: "failure" }],
        [{ context: "thin-factory/gate", state: "success" }],
        [{ context: "thin-factory/gate", state: "failure" }],
      ]),
    );

    const failedRounds = await GateRoundReaders.of(githubApi).countFailedRounds(57);

    assert.equal(failedRounds, 2);
    assert.equal(githubApi.requests[0]?.url, `${GithubApiStub.API_URL}${COMMITS_PATH}`);
    assert.equal(githubApi.requests[0].headers.get("authorization"), "Bearer reviewer-token");
  });

  it("doesn't count a conflict's error, a pending Gate or a failure of another context", async () => {
    const githubApi = GithubApiStub.answering(
      await GateRoundAnswers.withStatuses([
        [{ context: "thin-factory/gate", state: "error" }],
        [{ context: "thin-factory/gate", state: "pending" }],
        [{ context: "ci/build", state: "failure" }],
      ]),
    );

    assert.equal(await GateRoundReaders.of(githubApi).countFailedRounds(57), 0);
  });

  it("still counts a commit whose thin-factory/gate failed after a later status replaced the failure", async () => {
    const githubApi = GithubApiStub.answering(
      await GateRoundAnswers.withStatuses([
        [
          { context: "thin-factory/gate", state: "success" },
          { context: "thin-factory/gate", state: "failure" },
        ],
        [{ context: "thin-factory/gate", state: "error" }],
        [],
      ]),
    );

    assert.equal(await GateRoundReaders.of(githubApi).countFailedRounds(57), 1);
  });

  it("reads every page of the PR's commits", async () => {
    const fullPage = Array.from({ length: COMMIT_PAGE_SIZE }, (_commit, index) => ({ sha: `full-page-${String(index)}` }));
    const failedOnFullPage = GateRoundAnswers.statusPathOf("full-page-0");
    const githubApi = GithubApiStub.answering({
      [COMMITS_PATH]: fullPage,
      "/repos/mohasarc/sandbox/pulls/57/commits?per_page=100&page=2": [{ sha: "last-page-0" }],
      ...Object.fromEntries(fullPage.map((commit) => [GateRoundAnswers.statusPathOf(commit.sha), GateRoundAnswers.statusList([])])),
      [failedOnFullPage]: GateRoundAnswers.statusList([{ context: "thin-factory/gate", state: "failure" }]),
      [GateRoundAnswers.statusPathOf("last-page-0")]: GateRoundAnswers.statusList([{ context: "thin-factory/gate", state: "failure" }]),
    });

    assert.equal(await GateRoundReaders.of(githubApi).countFailedRounds(57), 2);
  });

  it("fails naming the request and the status when GitHub refuses", async () => {
    const githubApi = GithubApiStub.answeringWithStatus(UNAUTHORIZED_STATUS);

    await assert.rejects(GateRoundReaders.of(githubApi).countFailedRounds(57), /pulls\/57\/commits.*401/);
  });
});
