import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowTemplate } from "../support/workflow-template.ts";

const TEMPLATE = new WorkflowTemplate("factory-owner-review.yml");

describe("templates/workflows/factory-owner-review.yml", () => {
  it("is named as the Owner Decision workflow follows it", async () => {
    assert.match(await TEMPLATE.text(), /^name: Factory Owner Review$/m);
  });

  it("runs only on a submitted PR review", async () => {
    const template = await TEMPLATE.text();

    assert.ok(template.includes("\non:\n  pull_request_review:\n    types: [submitted]\n\n"));
  });

  it("holds no permission, no secret and no Environment", async () => {
    const template = await TEMPLATE.text();

    assert.match(template, /^permissions: \{\}$/m);
    assert.doesNotMatch(template, /secrets|environment:|permissions:(?! \{\})/);
  });

  it("checks out and runs nothing, so it runs no Factory or PR code", async () => {
    const jobs = await TEMPLATE.jobs();

    assert.deepEqual([...jobs.keys()], ["relay"]);
    const relayJob = await TEMPLATE.job("relay");
    assert.doesNotMatch(relayJob, /uses:|factory |node |pnpm|npm /);
  });
});
