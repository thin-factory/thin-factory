import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { GithubPullRequestLookup } from "../../src/entries/github-pull-request-lookup.ts";

interface RecordedRequest {
  readonly url: string;
  readonly headers: Headers;
}

class GithubApiStub {
  private static readonly OK_STATUS = 200;

  readonly requests: RecordedRequest[] = [];

  private readonly status: number;

  private readonly body: string;

  private constructor(status: number, body: string) {
    this.status = status;
    this.body = body;
  }

  static async answeringWithPullRequest(): Promise<GithubApiStub> {
    const body = await readFile(new URL("../fixtures/github-api/pull-request.json", import.meta.url), "utf8");
    return new GithubApiStub(GithubApiStub.OK_STATUS, body);
  }

  static async answeringWithPullRequestOfDeletedFork(): Promise<GithubApiStub> {
    const pullRequest = JSON.parse(await readFile(new URL("../fixtures/github-api/pull-request.json", import.meta.url), "utf8")) as { readonly head: object };
    return new GithubApiStub(GithubApiStub.OK_STATUS, JSON.stringify({ ...pullRequest, head: { ...pullRequest.head, repo: null } }));
  }

  static answeringWith(status: number): GithubApiStub {
    return new GithubApiStub(status, JSON.stringify({ message: "Not Found" }));
  }

  readonly fetch: typeof fetch = (input, init) => {
    this.requests.push({ url: input instanceof Request ? input.url : input.toString(), headers: new Headers(init?.headers) });
    return Promise.resolve(new Response(this.body, { status: this.status }));
  };
}

const NOT_FOUND_STATUS = 404;

describe("GithubPullRequestLookup.find", () => {
  it("reads the PR's head branch and repository from the GitHub REST API with the token", async () => {
    const githubApi = await GithubApiStub.answeringWithPullRequest();
    const lookup = new GithubPullRequestLookup({ repository: "mohasarc/sandbox", token: "token-57", fetchImplementation: githubApi.fetch });

    const pullRequestHead = await lookup.find(57);

    assert.deepEqual(pullRequestHead, { branch: "thin-factory/KUD-42", repository: "mohasarc/sandbox" });
    assert.equal(githubApi.requests.length, 1);
    assert.equal(githubApi.requests[0]?.url, "https://api.github.com/repos/mohasarc/sandbox/pulls/57");
    assert.equal(githubApi.requests[0].headers.get("authorization"), "Bearer token-57");
  });

  it("reads no head repository for a PR whose fork was deleted", async () => {
    const githubApi = await GithubApiStub.answeringWithPullRequestOfDeletedFork();
    const lookup = new GithubPullRequestLookup({ repository: "mohasarc/sandbox", token: "token-57", fetchImplementation: githubApi.fetch });

    const pullRequestHead = await lookup.find(57);

    assert.deepEqual(pullRequestHead, { branch: "thin-factory/KUD-42", repository: null });
  });

  it("fails naming the PR and the status when GitHub refuses", async () => {
    const githubApi = GithubApiStub.answeringWith(NOT_FOUND_STATUS);
    const lookup = new GithubPullRequestLookup({ repository: "mohasarc/sandbox", token: "token-57", fetchImplementation: githubApi.fetch });

    await assert.rejects(lookup.find(57), /mohasarc\/sandbox\/pulls\/57.*404/);
  });
});
