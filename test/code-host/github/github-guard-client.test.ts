import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { GithubGuardClient } from "../../../src/code-host/github/github-guard-client.ts";
import { GithubApiStub } from "../../support/github-api-stub.ts";

const COMMENTS_PATH = "/repos/mohasarc/sandbox/issues/57/comments";

const FORBIDDEN_STATUS = 403;

const COMMENT_SCHEMA = z.object({ id: z.number() });

class GuardClient {
  static of(githubApi: GithubApiStub): GithubGuardClient {
    return new GithubGuardClient({ repository: "mohasarc/sandbox", token: "builder-token", fetchImplementation: githubApi.fetch });
  }
}

describe("GithubGuardClient.post", () => {
  it("sends a POST with the JSON body and the headers a GET sends, and parses the answer", async () => {
    const githubApi = GithubApiStub.answering({ [`POST ${COMMENTS_PATH}`]: { id: 1 } });

    const comment = await GuardClient.of(githubApi).post("/issues/57/comments", { body: "a line" }, COMMENT_SCHEMA);

    assert.deepEqual(comment, { id: 1 });
    const [request] = githubApi.requests;
    assert.equal(request?.method, "POST");
    assert.equal(request.url, `${GithubApiStub.API_URL}${COMMENTS_PATH}`);
    assert.deepEqual(request.body, { body: "a line" });
    assert.equal(request.headers.get("authorization"), "Bearer builder-token");
    assert.equal(request.headers.get("accept"), "application/vnd.github+json");
    assert.equal(request.headers.get("x-github-api-version"), "2022-11-28");
    assert.equal(request.headers.get("content-type"), "application/json");
  });

  it("names the method, the path and the status when GitHub refuses the POST", async () => {
    const githubApi = GithubApiStub.answeringWithStatus(FORBIDDEN_STATUS);

    await assert.rejects(GuardClient.of(githubApi).post("/issues/57/comments", { body: "a line" }, COMMENT_SCHEMA), {
      message: `GitHub answered POST ${COMMENTS_PATH} with 403`,
    });
  });
});
