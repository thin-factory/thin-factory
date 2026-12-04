import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GithubGuardClient } from "../../../src/code-host/github/github-guard-client.ts";
import { GithubStatusLineWriter } from "../../../src/code-host/github/github-status-line-writer.ts";
import { GithubApiStub } from "../../support/github-api-stub.ts";

const COMMENTS_PATH = "/repos/mohasarc/sandbox/issues/57/comments";

describe("GithubStatusLineWriter.write", () => {
  it("posts the Status Line as a comment on the PR", async () => {
    const githubApi = GithubApiStub.answering({ [`POST ${COMMENTS_PATH}`]: { id: 1 } });
    const client = new GithubGuardClient({ repository: "mohasarc/sandbox", token: "builder-token", fetchImplementation: githubApi.fetch });

    await new GithubStatusLineWriter(client).write(57, "Thin Factory · Fix Build waiting");

    assert.deepEqual(
      githubApi.requests.map((request) => ({ method: request.method, url: request.url, body: request.body })),
      [{ method: "POST", url: `${GithubApiStub.API_URL}${COMMENTS_PATH}`, body: { body: "Thin Factory · Fix Build waiting" } }],
    );
  });
});
