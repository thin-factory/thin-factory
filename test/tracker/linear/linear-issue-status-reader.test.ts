import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { LinearGuardClient } from "../../../src/tracker/linear/linear-guard-client.ts";
import { LinearIssueStatusReader } from "../../../src/tracker/linear/linear-issue-status-reader.ts";
import { GraphqlApiStub } from "../../support/graphql-api-stub.ts";

const THIN_FACTORY_DIRECTORY = fileURLToPath(new URL("../../..", import.meta.url));

describe("LinearIssueStatusReader.statusOf", () => {
  it("reads the status name of the Issue with the identifier", async () => {
    const linearApi = GraphqlApiStub.answering({ data: { issue: { identifier: "KUD-42", state: { name: "In Review" } } } });
    const client = new LinearGuardClient({ apiKey: "lin_api_key", fetchImplementation: linearApi.fetch, thinFactoryDirectory: THIN_FACTORY_DIRECTORY });

    const status = await new LinearIssueStatusReader(client).statusOf("KUD-42");

    assert.equal(status, "In Review");
    assert.deepEqual(
      linearApi.requests.map((request) => request.body),
      [{ query: await readFile(new URL("../../../providers/tracker/linear/guard-queries/issue-status.graphql", import.meta.url), "utf8"), variables: { identifier: "KUD-42" } }],
    );
  });
});
