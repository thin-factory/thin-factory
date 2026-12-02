import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowTemplate } from "../support/workflow-template.ts";

const TEMPLATE = new WorkflowTemplate("factory-owner-decision.yml");
const SECRET_READS_IN_ORDER = ["FACTORY_GITHUB_TOKEN", "LINEAR_API_KEY", "FACTORY_GITHUB_TOKEN"];
const PULL_REQUEST_FROM_EVENT = "${{ github.event.workflow_run.pull_requests[0].number || github.event.issue.number || github.event.pull_request.number }}";
const TRIGGERS = [
  "on:",
  "  workflow_run:",
  '    workflows: ["Factory Owner Review"]',
  "    types: [completed]",
  "  issue_comment:",
  "    types: [created]",
  "  pull_request_target:",
  "    types: [closed]",
].join("\n");
const JOB_CONDITION = "if: github.event.workflow_run.pull_requests[0].number || (github.event.issue.pull_request && startsWith(github.event.comment.body, '/')) || github.event.pull_request.number";

class OwnerDecisionTemplate {
  static async triggers(): Promise<string> {
    const template = await TEMPLATE.text();
    const triggersStart = template.indexOf("\non:\n") + 1;
    return template.slice(triggersStart, template.indexOf("\n\n", triggersStart));
  }
}

describe("templates/workflows/factory-owner-decision.yml", () => {
  it("runs factory owner-decision in one job", async () => {
    const jobs = await TEMPLATE.jobs();

    assert.deepEqual([...jobs.keys()], ["decide"]);
    assert.match(jobs.get("decide") ?? "", /factory owner-decision --pull-request "\$FACTORY_PULL_REQUEST"\n/);
  });

  it("runs after the Owner review relay, on PR comments and on closed PRs, never on pull_request or pull_request_review", async () => {
    const template = await TEMPLATE.text();

    assert.equal(await OwnerDecisionTemplate.triggers(), TRIGGERS);
    assert.doesNotMatch(template, /^\s+pull_request:/m);
    assert.doesNotMatch(template, /pull_request_review/);
  });

  it("decides on one PR at a time, taking its number from the event", async () => {
    const template = await TEMPLATE.text();
    const decideJob = await TEMPLATE.job("decide");

    assert.ok(template.includes(`\nconcurrency: factory-owner-decision-${PULL_REQUEST_FROM_EVENT}\n`));
    assert.doesNotMatch(template, /cancel-in-progress/);
    assert.ok(decideJob.includes(`FACTORY_PULL_REQUEST: ${PULL_REQUEST_FROM_EVENT}`));
  });

  it("skips events without a PR and comments that are not commands, so its own PR comments cannot rerun it", async () => {
    const decideJob = await TEMPLATE.job("decide");

    assert.ok(WorkflowTemplate.settingsOf(decideJob).includes(`\n    ${JOB_CONDITION}\n`));
  });

  it("gives the Provider secrets only to its job in the default-branch factory Environment", async () => {
    const template = await TEMPLATE.text();
    const decideJob = await TEMPLATE.job("decide");

    assert.match(WorkflowTemplate.settingsOf(decideJob), /\n {4}environment: factory\n/);
    assert.deepEqual(WorkflowTemplate.secretsIn(decideJob), SECRET_READS_IN_ORDER);
    assert.equal(template.split("secrets").length - 1, SECRET_READS_IN_ORDER.length);
    assert.match(template, /^permissions:\n {2}contents: read\n/m);
  });

  it("checks out only the default-branch Project and the pinned Factory, never PR code", async () => {
    const decideJob = await TEMPLATE.job("decide");

    assert.deepEqual([...decideJob.matchAll(/^\s+(ref: .*)$/gm)].map((match) => match[1]), ["ref: ${{ vars.FACTORY_REF }}"]);
    assert.doesNotMatch(decideJob, /head_sha|headSha|pull_request\.head|\.head\./);
    assert.doesNotMatch(decideJob, /pull\/|gh pr |git fetch|git checkout|download-artifact/);
  });

  it("uses no Actions cache", async () => {
    const template = await TEMPLATE.text();

    assert.doesNotMatch(template, /^\s+cache:/m);
    assert.doesNotMatch(template, /actions\/cache/);
  });
});
