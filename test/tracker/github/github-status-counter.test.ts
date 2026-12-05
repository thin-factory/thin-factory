import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { GithubProjectScope } from "../../../src/tracker/github/github-project-scope.ts";
import { GithubStatusCounter } from "../../../src/tracker/github/github-status-counter.ts";
import { GithubTrackerClient } from "../../../src/tracker/github/github-tracker-client.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

const UTC_MIDNIGHT = new Date("2026-12-02T00:00:00.000Z");

class GithubFixture {
  static async read(fileName: string): Promise<object> {
    return JSON.parse(await readFile(new URL(`../../fixtures/github-api/${fileName}`, import.meta.url), "utf8")) as object;
  }
}

class GuardQuery {
  static read(fileName: string): Promise<string> {
    return readFile(new URL(`../../../providers/tracker/github/guard-queries/${fileName}`, import.meta.url), "utf8");
  }
}

class ProjectItem {
  static issue(number: number, status: string | null, nameWithOwner = "acme/app"): object {
    return { fieldValueByName: ProjectItem.statusValueOf(status), content: { __typename: "Issue", number, repository: { nameWithOwner } } };
  }

  static pullRequest(status: string): object {
    return { fieldValueByName: ProjectItem.statusValueOf(status), content: { __typename: "PullRequest" } };
  }

  static draftIssue(status: string): object {
    return { fieldValueByName: ProjectItem.statusValueOf(status), content: { __typename: "DraftIssue" } };
  }

  private static statusValueOf(status: string | null): object | null {
    if (status === null) return null;
    return { name: status };
  }
}

class ProjectItemPage {
  static of(items: readonly object[], endCursor: string | null = null): object {
    return { data: { organization: { projectV2: { items: { nodes: items, pageInfo: { hasNextPage: endCursor !== null, endCursor } } } } } };
  }
}

class StatusCounting {
  static counterOf(githubApi: GraphqlApiStub): GithubStatusCounter {
    const client = new GithubTrackerClient({ token: "ghs_token", fetchImplementation: githubApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });
    return new GithubStatusCounter(client, new GithubProjectScope({ organization: "acme", number: 7 }, "acme/app"));
  }
}

describe("GithubStatusCounter.countIssuesIn", () => {
  it("counts the repository's Issues in the Status on the Project", async () => {
    const githubApi = GraphqlApiStub.answering(
      ProjectItemPage.of([ProjectItem.issue(1, "In Review"), ProjectItem.issue(2, "Todo"), ProjectItem.issue(3, "In Review", "Acme/App"), ProjectItem.issue(4, null)]),
    );

    const count = await StatusCounting.counterOf(githubApi).countIssuesIn("In Review");

    assert.equal(count, 2);
    assert.deepEqual(
      githubApi.requests.map((request) => request.body),
      [{ query: await GuardQuery.read("project-items.graphql"), variables: { organization: "acme", number: 7, first: GithubStatusCounter.ITEM_PAGE_SIZE, after: null } }],
    );
  });

  it("counts every page of the Project's items", async () => {
    const githubApi = GraphqlApiStub.answering(ProjectItemPage.of([ProjectItem.issue(1, "In Progress")], "cursor-2"), ProjectItemPage.of([ProjectItem.issue(2, "In Progress")]));

    const count = await StatusCounting.counterOf(githubApi).countIssuesIn("In Progress");

    assert.equal(count, 2);
    assert.deepEqual(githubApi.requests[1]?.body.variables, { organization: "acme", number: 7, first: GithubStatusCounter.ITEM_PAGE_SIZE, after: "cursor-2" });
  });

  it("ignores pull requests, draft items and Issues of other repositories", async () => {
    const githubApi = GraphqlApiStub.answering(
      ProjectItemPage.of([ProjectItem.pullRequest("In Review"), ProjectItem.draftIssue("In Review"), ProjectItem.issue(5, "In Review", "acme/other"), { fieldValueByName: { name: "In Review" }, content: null }]),
    );

    const count = await StatusCounting.counterOf(githubApi).countIssuesIn("In Review");

    assert.equal(count, 0);
  });

  it("counts no Issue in a Status the Project names differently, or with a Status value without a name", async () => {
    const githubApi = GraphqlApiStub.answering(ProjectItemPage.of([ProjectItem.issue(1, "in review"), { fieldValueByName: { name: null }, content: { __typename: "Issue", number: 2, repository: { nameWithOwner: "acme/app" } } }]));

    const count = await StatusCounting.counterOf(githubApi).countIssuesIn("In Review");

    assert.equal(count, 0);
  });

  it("fails naming the Project when the organization has no such Project", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { organization: { projectV2: null } }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a ProjectV2 with the number 7." }] });

    await assert.rejects(StatusCounting.counterOf(githubApi).countIssuesIn("In Review"), /Project acme\/7 not found/);
  });

  it("fails naming the Project when the organization doesn't exist", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { organization: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to an Organization with the login of 'acme'." }] });

    await assert.rejects(StatusCounting.counterOf(githubApi).countIssuesIn("In Review"), /Project acme\/7 not found/);
  });
});

describe("GithubStatusCounter.countMovesIntoSince", () => {
  it("counts the repository's Issues' moves into the Status on the Project since the moment, skipping automated ones and ones on an unreadable Project", async () => {
    const githubApi = GraphqlApiStub.answering(await GithubFixture.read("status-moves-since.json"));

    const count = await StatusCounting.counterOf(githubApi).countMovesIntoSince("In Progress", UTC_MIDNIGHT);

    assert.equal(count, 2);
    assert.deepEqual(githubApi.requests[0]?.body, {
      query: await GuardQuery.read("status-moves-since.graphql"),
      variables: {
        organization: "acme",
        number: 7,
        since: UTC_MIDNIGHT.toISOString(),
        first: GithubStatusCounter.ITEM_PAGE_SIZE,
        historyFirst: GithubStatusCounter.HISTORY_PAGE_SIZE,
        after: null,
      },
    });
  });

  it("counts only moves into the Status it is given", async () => {
    const githubApi = GraphqlApiStub.answering(await GithubFixture.read("status-moves-since.json"));

    const count = await StatusCounting.counterOf(githubApi).countMovesIntoSince("Fixing", UTC_MIDNIGHT);

    assert.equal(count, 1);
  });

  it("counts the moves on every page of the Project's items", async () => {
    const githubApi = GraphqlApiStub.answering(ProjectItemPage.of([], "cursor-2"), await GithubFixture.read("status-moves-since.json"));

    const count = await StatusCounting.counterOf(githubApi).countMovesIntoSince("In Progress", UTC_MIDNIGHT);

    assert.equal(count, 2);
    assert.equal(githubApi.requests[1]?.body.variables.after, "cursor-2");
  });
});
