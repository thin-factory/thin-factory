import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { GithubIssueStatusReader } from "../../../src/tracker/github/github-issue-status-reader.ts";
import { GithubProjectScope } from "../../../src/tracker/github/github-project-scope.ts";
import { GithubTrackerClient } from "../../../src/tracker/github/github-tracker-client.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

class IssueStatusAnswer {
  static of(...projectItems: readonly object[]): object {
    return { data: { repository: { issue: { projectItems: { nodes: projectItems } } } } };
  }

  static itemOn(organization: string, number: number, statusValue: object | null): object {
    return { project: { number, owner: { login: organization } }, fieldValueByName: statusValue };
  }
}

class StatusReaderOf {
  static stub(githubApi: GraphqlApiStub): GithubIssueStatusReader {
    const client = new GithubTrackerClient({ token: "ghs_token", fetchImplementation: githubApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });
    return new GithubIssueStatusReader(client, new GithubProjectScope({ organization: "acme", number: 7 }, "acme/app"));
  }
}

describe("GithubIssueStatusReader.statusOf", () => {
  it("reads the Status of the Issue's item on the Project, ignoring its items on other Projects", async () => {
    const githubApi = GraphqlApiStub.answering(
      IssueStatusAnswer.of(IssueStatusAnswer.itemOn("acme", 3, { name: "Done" }), IssueStatusAnswer.itemOn("other", 7, { name: "Todo" }), IssueStatusAnswer.itemOn("ACME", 7, { name: "In Review" })),
    );

    const status = await StatusReaderOf.stub(githubApi).statusOf("42");

    assert.equal(status, "In Review");
    assert.deepEqual(
      githubApi.requests.map((request) => request.body),
      [{ query: await readFile(new URL("../../../providers/tracker/github/guard-queries/issue-status.graphql", import.meta.url), "utf8"), variables: { owner: "acme", name: "app", number: 42 } }],
    );
  });

  it("reads no Status when the Issue's item on the Project has none", async () => {
    const githubApi = GraphqlApiStub.answering(IssueStatusAnswer.of(IssueStatusAnswer.itemOn("acme", 7, null)));

    const status = await StatusReaderOf.stub(githubApi).statusOf("42");

    assert.equal(status, "no Status");
  });

  it("reads no Status when the Status value of the Issue's item on the Project has no name", async () => {
    const githubApi = GraphqlApiStub.answering(IssueStatusAnswer.of(IssueStatusAnswer.itemOn("acme", 7, { name: null })));

    const status = await StatusReaderOf.stub(githubApi).statusOf("42");

    assert.equal(status, "no Status");
  });
});

describe("GithubIssueStatusReader.statusOf failures", () => {
  it("fails without asking GitHub for an identifier that isn't an Issue number", async () => {
    const githubApi = GraphqlApiStub.answering();

    await assert.rejects(StatusReaderOf.stub(githubApi).statusOf("#42"), /#42 is not an Issue number/);
    assert.equal(githubApi.requests.length, 0);
  });

  it("fails naming the repository when the Issue doesn't exist", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { repository: { issue: null } }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to an Issue with the number of 42." }] });

    await assert.rejects(StatusReaderOf.stub(githubApi).statusOf("42"), /Issue 42 not found in acme\/app/);
  });

  it("fails naming the repository when it doesn't exist", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { repository: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a Repository with the name 'acme/app'." }] });

    await assert.rejects(StatusReaderOf.stub(githubApi).statusOf("42"), /Repository acme\/app not found/);
  });

  it("fails naming the Project when the Issue isn't on it", async () => {
    const githubApi = GraphqlApiStub.answering(IssueStatusAnswer.of(IssueStatusAnswer.itemOn("acme", 3, { name: "Todo" })));

    await assert.rejects(StatusReaderOf.stub(githubApi).statusOf("42"), /Issue 42 is not on Project acme\/7/);
  });
});
