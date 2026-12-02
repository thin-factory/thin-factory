import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowTemplate } from "../support/workflow-template.ts";

const TEMPLATE = new WorkflowTemplate("factory-gate.yml");
const PROVIDER_SECRETS = ["LINEAR_API_KEY", "FACTORY_GITHUB_TOKEN"];
const PROVIDER_JOBS = ["start", "finish"];
const FACTORY_REF_CHECKOUT = "ref: ${{ vars.FACTORY_REF }}";
const STARTED_GATE_FROM_START = "FACTORY_STARTED_GATE: ${{ needs.start.outputs.started_gate }}";
const PULL_REQUEST_FROM_EVENT = "${{ github.event.workflow_run.pull_requests[0].number || github.event.pull_request.number }}";
const TRIGGERS = [
  "on:",
  "  workflow_run:",
  '    workflows: ["CI"]',
  "    types: [completed]",
  "  pull_request_target:",
  "    types: [opened, synchronize, edited]",
].join("\n");
const AGENT_CHECKOUTS = [
  "      - name: Check out the Project's default branch",
  "        uses: actions/checkout@v4",
  "        with:",
  "          path: project",
  "          persist-credentials: false",
  "      - name: Check out the PR head apart from it",
  "        uses: actions/checkout@v4",
  "        with:",
  "          path: pull-request",
  "          ref: ${{ fromJSON(needs.start.outputs.started_gate).headSha }}",
  "          persist-credentials: false",
].join("\n");
const AGENT_JOB_SETTINGS = [
  "  agent:",
  "    needs: start",
  "    if: needs.start.outputs.started_gate != ''",
  "    runs-on: ubuntu-latest",
  "    timeout-minutes: 30",
  "    permissions:",
  "      contents: read",
  "    steps:",
].join("\n");

class GateTemplate {
  static async triggers(): Promise<string> {
    const template = await TEMPLATE.text();
    const triggersStart = template.indexOf("\non:\n") + 1;
    return template.slice(triggersStart, template.indexOf("\n\n", triggersStart));
  }

  static refsIn(job: string): string[] {
    return [...job.matchAll(/^\s+(ref: .*)$/gm)].map((match) => match[1] ?? "");
  }

  static occurrences(job: string, text: string): number {
    return job.split(text).length - 1;
  }
}

describe("templates/workflows/factory-gate.yml", () => {
  it("runs the Gate as start, agent and finish jobs", async () => {
    const jobs = await TEMPLATE.jobs();

    assert.deepEqual([...jobs.keys()], ["start", "agent", "finish"]);
    assert.match(jobs.get("start") ?? "", /factory gate start /);
    assert.match(jobs.get("agent") ?? "", /factory gate agent /);
    assert.match(jobs.get("finish") ?? "", /factory gate finish /);
  });

  it("runs on a completed CI workflow and on pull_request_target, never on pull_request or pull_request_review", async () => {
    const template = await TEMPLATE.text();

    assert.equal(await GateTemplate.triggers(), TRIGGERS);
    assert.doesNotMatch(template, /^\s+pull_request:/m);
    assert.doesNotMatch(template, /pull_request_review/);
  });

  it("gates one PR at a time, taking its number from the event and skipping events without one", async () => {
    const template = await TEMPLATE.text();
    const startJob = await TEMPLATE.job("start");

    assert.match(template, /^concurrency: factory-gate-\$\{\{ github\.event\.workflow_run\.pull_requests\[0\]\.number \|\| github\.event\.pull_request\.number \}\}$/m);
    assert.match(WorkflowTemplate.settingsOf(startJob), /\n {4}if: github\.event\.workflow_run\.pull_requests\[0\]\.number \|\| github\.event\.pull_request\.number\n/);
    assert.ok(startJob.includes(`FACTORY_PULL_REQUEST: ${PULL_REQUEST_FROM_EVENT}`));
    assert.match(startJob, /factory gate start --pull-request "\$FACTORY_PULL_REQUEST" /);
  });

  it("gives the agent job only read access, no Environment and only the Harness credential", async () => {
    const agentJob = await TEMPLATE.job("agent");

    assert.equal(WorkflowTemplate.settingsOf(agentJob), AGENT_JOB_SETTINGS);
    assert.deepEqual(WorkflowTemplate.secretsIn(agentJob), ["CLAUDE_CODE_OAUTH_TOKEN"]);
  });

  it("names every secret it reads, so no job reads the secrets context whole or by index", async () => {
    for (const [jobName, job] of await TEMPLATE.jobs()) {
      assert.equal(GateTemplate.occurrences(job, "secrets"), WorkflowTemplate.secretsIn(job).length, `${jobName} reads secrets without naming them`);
    }
  });

  it("runs the Reviewability Check from the default branch, with the PR head checked out apart from it", async () => {
    const agentJob = await TEMPLATE.job("agent");

    assert.ok(agentJob.includes(AGENT_CHECKOUTS));
    assert.match(agentJob, /- name: Run the Reviewability Check\n {8}working-directory: project\n/);
    assert.match(agentJob, /factory gate agent .*--pull-request-checkout "\$GITHUB_WORKSPACE\/pull-request"/);
  });

  it("gives the Provider secrets only to jobs in the default-branch factory Environment", async () => {
    for (const jobName of PROVIDER_JOBS) {
      const job = await TEMPLATE.job(jobName);
      const secrets = WorkflowTemplate.secretsIn(job);
      assert.match(WorkflowTemplate.settingsOf(job), /\n {4}environment: factory\n/, `${jobName} is not in the factory Environment`);
      for (const providerSecret of PROVIDER_SECRETS) assert.ok(secrets.includes(providerSecret), `${jobName} lacks ${providerSecret}`);
    }
  });

  it("checks out the PR head only in the agent job", async () => {
    for (const jobName of PROVIDER_JOBS) {
      const job = await TEMPLATE.job(jobName);
      assert.deepEqual(GateTemplate.refsIn(job), [FACTORY_REF_CHECKOUT], `${jobName} checks out more than the Factory`);
      assert.doesNotMatch(job, /head_sha|headSha|pull_request\.head|\.head\./, `${jobName} reads the PR head`);
      assert.doesNotMatch(job, /pull\/|gh pr |git fetch|git checkout/, `${jobName} fetches PR code`);
    }
    assert.deepEqual(GateTemplate.refsIn(await TEMPLATE.job("agent")), ["ref: ${{ fromJSON(needs.start.outputs.started_gate).headSha }}"]);
  });

  it("hands the started Gate to the agent and finish jobs only through the start job's outputs", async () => {
    const agentJob = await TEMPLATE.job("agent");
    const finishJob = await TEMPLATE.job("finish");

    assert.ok(agentJob.includes(STARTED_GATE_FROM_START));
    assert.ok(finishJob.includes(STARTED_GATE_FROM_START));
    assert.deepEqual(WorkflowTemplate.downloadedArtifacts(finishJob), ["factory-gate-handoff"]);
    for (const jobName of PROVIDER_JOBS) {
      const job = await TEMPLATE.job(jobName);
      assert.equal(GateTemplate.occurrences(job, "download-artifact@"), WorkflowTemplate.downloadedArtifacts(job).length, `${jobName} downloads an unnamed artifact`);
    }
    assert.deepEqual(WorkflowTemplate.downloadedArtifacts(await TEMPLATE.job("start")), []);
  });

  it("finishes every started Gate, whatever the agent job's result", async () => {
    const finishJob = await TEMPLATE.job("finish");

    assert.match(WorkflowTemplate.settingsOf(finishJob), /\n {4}if: always\(\) && needs\.start\.outputs\.started_gate != ''\n/);
    assert.match(finishJob, /- name: Receive the handoff\n {8}continue-on-error: true\n {8}uses: actions\/download-artifact@v4\n/);
    assert.ok(finishJob.includes("FACTORY_AGENT_JOB_RESULT: ${{ needs.agent.result }}"));
    assert.match(finishJob, /factory gate finish .* --agent-job-result "\$FACTORY_AGENT_JOB_RESULT"\n/);
  });

  it("uses no Actions cache", async () => {
    const template = await TEMPLATE.text();

    assert.doesNotMatch(template, /^\s+cache:/m);
    assert.doesNotMatch(template, /actions\/cache/);
  });
});
