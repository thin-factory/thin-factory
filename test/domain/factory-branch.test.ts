import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FactoryBranch } from "../../src/domain/factory-branch.ts";

describe("FactoryBranch.issueIdentifier", () => {
  it("reads the Issue identifier of a Factory branch", () => {
    assert.equal(FactoryBranch.issueIdentifier(FactoryBranch.forIssue("FAC-12")), "FAC-12");
  });

  it("reads no Issue identifier from a branch outside factory/", () => {
    assert.equal(FactoryBranch.issueIdentifier("feature/FAC-12"), undefined);
    assert.equal(FactoryBranch.issueIdentifier("main"), undefined);
  });

  it("reads no Issue identifier from the bare factory/ prefix", () => {
    assert.equal(FactoryBranch.issueIdentifier("factory/"), undefined);
  });
});
