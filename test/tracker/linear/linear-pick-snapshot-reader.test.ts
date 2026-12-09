import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { LinearGuardClient } from "../../../src/tracker/linear/linear-guard-client.ts";
import { LinearPickSnapshotReader } from "../../../src/tracker/linear/linear-pick-snapshot-reader.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

class LinearFixture {
  static async read(fileName: string): Promise<object> {
    return JSON.parse(await readFile(new URL(`../../fixtures/linear-api/${fileName}`, import.meta.url), "utf8")) as object;
  }
}

describe("LinearPickSnapshotReader.read", () => {
  it("reads each picked Issue's state, labels, Blockers and Sub-Issue count, in the agent's order", async () => {
    const linearApi = GraphqlApiStub.answering(await LinearFixture.read("pick-candidates.json"));
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    const candidates = await new LinearPickSnapshotReader(client, "1a2b3c4d5e6f").read(["KUD-4", "KUD-3"]);

    assert.deepEqual(candidates, [
      {
        identifier: "KUD-4",
        issueId: "8b1f2c3d-0000-4000-8000-000000000004",
        statusName: "Todo",
        labelNames: ["type:bug"],
        blockers: [
          { identifier: "KUD-1", finished: true },
          { identifier: "KUD-2", finished: false },
          { identifier: "KUD-9", finished: true },
        ],
        subIssueCount: 2,
      },
      {
        identifier: "KUD-3",
        issueId: "8b1f2c3d-0000-4000-8000-000000000003",
        statusName: "Todo",
        labelNames: ["type:feature", "owner-held"],
        blockers: [],
        subIssueCount: 0,
      },
    ]);
  });

  it("asks Linear for the picked Issues of the Linear project with the pick-candidate guard query", async () => {
    const linearApi = GraphqlApiStub.answering(await LinearFixture.read("pick-candidates.json"));
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });
    const pickCandidateQuery = await readFile(new URL("../../../providers/tracker/linear/guard-queries/pick-candidate.graphql", import.meta.url), "utf8");

    await new LinearPickSnapshotReader(client, "1a2b3c4d5e6f").read(["KUD-4", "OPS-7", "KUD-3", "nonsense"]);

    assert.equal(linearApi.requests.length, 1);
    assert.deepEqual(linearApi.requests[0]?.body, { query: pickCandidateQuery, variables: { project: "1a2b3c4d5e6f", numbers: [4, 7, 3] } });
  });

  it("reads nothing from Linear when the agent picked nothing", async () => {
    const linearApi = GraphqlApiStub.answering();
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    const candidates = await new LinearPickSnapshotReader(client, "1a2b3c4d5e6f").read([]);

    assert.deepEqual(candidates, []);
    assert.equal(linearApi.requests.length, 0);
  });
});
