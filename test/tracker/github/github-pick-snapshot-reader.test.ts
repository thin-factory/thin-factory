import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { GithubPickSnapshotReader } from "../../../src/tracker/github/github-pick-snapshot-reader.ts";
import { GithubProjectScope } from "../../../src/tracker/github/github-project-scope.ts";
import { GithubTrackerClient } from "../../../src/tracker/github/github-tracker-client.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

const MISSING_ISSUE = { data: { repository: { issue: null } }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to an Issue with the number of 43." }] };

class PickCandidateAnswer {
  static async ofIssue42(): Promise<object> {
    return JSON.parse(await readFile(new URL("../../fixtures/github-api/pick-candidate.json", import.meta.url), "utf8")) as object;
  }

  static ofIssue(number: number, projectItems: readonly object[]): object {
    const issue = { id: `I_${String(number)}`, number, labels: { nodes: [] }, blockedBy: { nodes: [] }, subIssues: { totalCount: 0 }, projectItems: { nodes: projectItems } };
    return { data: { repository: { issue } } };
  }

  static itemOn(organization: string, number: number, statusValue: object | null): object {
    return { project: { number, owner: { login: organization } }, fieldValueByName: statusValue };
  }
}

class PickReaderOf {
  static stub(githubApi: GraphqlApiStub): GithubPickSnapshotReader {
    const client = new GithubTrackerClient({ token: "ghs_token", fetchImplementation: githubApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });
    return new GithubPickSnapshotReader(client, new GithubProjectScope({ organization: "acme", number: 7 }, "acme/app"));
  }
}

describe("GithubPickSnapshotReader.read", () => {
  it("reads a picked Issue's Status on the Project, labels, Blockers and Sub-Issue count", async () => {
    const githubApi = GraphqlApiStub.answering(await PickCandidateAnswer.ofIssue42());

    const candidates = await PickReaderOf.stub(githubApi).read(["42"]);

    assert.deepEqual(candidates, [
      {
        identifier: "42",
        issueId: "I_kwDOAcme42",
        statusName: "Todo",
        labelNames: ["type:bug", "owner-held"],
        blockers: [
          { identifier: "40", finished: true },
          { identifier: "41", finished: false },
          { identifier: "acme/other#57", finished: false },
        ],
        subIssueCount: 2,
      },
    ]);
  });

  it("asks GitHub for each picked Issue with the pick-candidate guard query, in the agent's order", async () => {
    const githubApi = GraphqlApiStub.answering(PickCandidateAnswer.ofIssue(44, [PickCandidateAnswer.itemOn("acme", 7, { name: "Todo" })]), await PickCandidateAnswer.ofIssue42());
    const pickCandidateQuery = await readFile(new URL("../../../providers/tracker/github/guard-queries/pick-candidate.graphql", import.meta.url), "utf8");

    const candidates = await PickReaderOf.stub(githubApi).read(["44", "42"]);

    assert.deepEqual(
      candidates.map((candidate) => candidate.identifier),
      ["44", "42"],
    );
    assert.deepEqual(
      githubApi.requests.map((request) => request.body),
      [
        { query: pickCandidateQuery, variables: { owner: "acme", name: "app", number: 44 } },
        { query: pickCandidateQuery, variables: { owner: "acme", name: "app", number: 42 } },
      ],
    );
  });

  it("skips an identifier that isn't an Issue number without asking GitHub", async () => {
    const githubApi = GraphqlApiStub.answering();

    const candidates = await PickReaderOf.stub(githubApi).read(["#42", "KUD-42", "042"]);

    assert.deepEqual(candidates, []);
    assert.equal(githubApi.requests.length, 0);
  });

  it("skips an Issue that doesn't exist and one that isn't on the Project", async () => {
    const githubApi = GraphqlApiStub.answering(MISSING_ISSUE, PickCandidateAnswer.ofIssue(44, [PickCandidateAnswer.itemOn("acme", 3, { name: "Todo" })]));

    const candidates = await PickReaderOf.stub(githubApi).read(["43", "44"]);

    assert.deepEqual(candidates, []);
  });

  it("fails naming the repository when it doesn't exist", async () => {
    const githubApi = GraphqlApiStub.answering({ data: { repository: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a Repository with the name 'acme/app'." }] });

    await assert.rejects(PickReaderOf.stub(githubApi).read(["42"]), /Repository acme\/app not found/);
  });

  it("reads no Status for an Issue whose item on the Project has none", async () => {
    const githubApi = GraphqlApiStub.answering(PickCandidateAnswer.ofIssue(44, [PickCandidateAnswer.itemOn("acme", 7, null)]));

    const candidates = await PickReaderOf.stub(githubApi).read(["44"]);

    assert.equal(candidates[0]?.statusName, "no Status");
  });
});
