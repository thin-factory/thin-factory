import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { LinearCapsSnapshotReader } from "../../src/guards/linear-caps-snapshot-reader.ts";
import { LinearGuardClient } from "../../src/tracker/linear/linear-guard-client.ts";
import { LinearApiStub } from "../support/linear-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../..", import.meta.url));

const NOW = new Date("2026-12-02T09:30:00.000Z");

const UTC_MIDNIGHT = "2026-12-02T00:00:00.000Z";

const NO_BUILDS_TODAY = { data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } };

class LinearFixture {
  static async read(fileName: string): Promise<object> {
    return JSON.parse(await readFile(new URL(`../fixtures/linear-api/${fileName}`, import.meta.url), "utf8")) as object;
  }
}

class GuardQuery {
  static read(fileName: string): Promise<string> {
    return readFile(new URL(`../../providers/linear/guard-queries/${fileName}`, import.meta.url), "utf8");
  }
}

class IssuePage {
  static of(issueCount: number, endCursor: string | null = null): object {
    const nodes = Array.from({ length: issueCount }, (_unused, index) => ({ id: `issue-${String(index)}` }));
    return { data: { issues: { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } } } };
  }
}

class CapsReading {
  static readerOf(linearApi: LinearApiStub): LinearCapsSnapshotReader {
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });
    return new LinearCapsSnapshotReader({ client, team: "KUD", now: () => NOW });
  }
}

describe("LinearCapsSnapshotReader.read", () => {
  it("counts the team's Issues In Progress and in Fixing as Builds running, apart from those In Review", async () => {
    const linearApi = LinearApiStub.answering(IssuePage.of(1), IssuePage.of(2), IssuePage.of(4), NO_BUILDS_TODAY);

    const snapshot = await CapsReading.readerOf(linearApi).read();

    assert.equal(snapshot.buildingCount, 3);
    assert.equal(snapshot.inReviewCount, 4);
    const issuesByStatusQuery = await GuardQuery.read("issues-by-status.graphql");
    assert.deepEqual(
      linearApi.requests.slice(0, 3).map((request) => request.body),
      [
        { query: issuesByStatusQuery, variables: { team: "KUD", status: "In Progress", first: LinearCapsSnapshotReader.ISSUE_PAGE_SIZE, after: null } },
        { query: issuesByStatusQuery, variables: { team: "KUD", status: "Fixing", first: LinearCapsSnapshotReader.ISSUE_PAGE_SIZE, after: null } },
        { query: issuesByStatusQuery, variables: { team: "KUD", status: "In Review", first: LinearCapsSnapshotReader.ISSUE_PAGE_SIZE, after: null } },
      ],
    );
  });

  it("counts every page of a status", async () => {
    const linearApi = LinearApiStub.answering(IssuePage.of(2, "cursor-2"), IssuePage.of(1), IssuePage.of(0), IssuePage.of(0), NO_BUILDS_TODAY);

    const snapshot = await CapsReading.readerOf(linearApi).read();

    assert.equal(snapshot.buildingCount, 3);
    assert.deepEqual(linearApi.requests[1]?.body.variables, { team: "KUD", status: "In Progress", first: LinearCapsSnapshotReader.ISSUE_PAGE_SIZE, after: "cursor-2" });
  });

  it("counts moves to In Progress or Fixing since 00:00 UTC over the team's Issues updated since then", async () => {
    const linearApi = LinearApiStub.answering(IssuePage.of(0), IssuePage.of(0), IssuePage.of(0), await LinearFixture.read("builds-started-today.json"));

    const snapshot = await CapsReading.readerOf(linearApi).read();

    assert.equal(snapshot.buildsStartedToday, 3);
    assert.deepEqual(linearApi.requests[3]?.body, {
      query: await GuardQuery.read("builds-started-today.graphql"),
      variables: { team: "KUD", since: UTC_MIDNIGHT, first: LinearCapsSnapshotReader.ISSUE_PAGE_SIZE, historyFirst: LinearCapsSnapshotReader.HISTORY_PAGE_SIZE, after: null },
    });
  });
});
