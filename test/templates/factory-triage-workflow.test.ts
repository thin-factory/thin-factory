import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowTemplate } from "../support/workflow-template.ts";

const TEMPLATE = new WorkflowTemplate("factory-triage.yml");
const PROVIDER_SECRETS = ["LINEAR_API_KEY", "FACTORY_GITHUB_TOKEN"];
const PROVIDER_JOBS = ["start", "finish"];
const FACTORY_REF_CHECKOUT = "ref: ${{ vars.FACTORY_REF }}";
const STARTED_TRIAGE_OUTPUT = "needs.start.outputs.started_triage";
const TOP_LEVEL_PERMISSIONS = "\npermissions:\n  contents: read\n\njobs:\n";
const CHECKOUT = "uses: actions/checkout@v4";
const NO_PERSISTED_CREDENTIALS = "persist-credentials: false";
const TRIGGERS = ["on:", "  schedule:", '    - cron: "0 6 * * *"', "  workflow_dispatch:"].join("\n");
const AGENT_JOB_SETTINGS = [
  "  agent:",
  "    needs: start",
  "    if: needs.start.outputs.started_triage != ''",
  "    runs-on: ubuntu-latest",
  "    timeout-minutes: 60",
  "    permissions:",
  "      contents: read",
  "    steps:",
].join("\n");

class TriageTemplate {
  static steps(job: string): string[] {
    return job.split(/\n {6}- /).slice(1);
  }
}

describe("templates/workflows/factory-triage.yml", () => {
  it("runs the Triage as start, agent and finish jobs", async () => {
    const jobs = await TEMPLATE.jobs();

    assert.deepEqual([...jobs.keys()], ["start", "agent", "finish"]);
    assert.match(jobs.get("start") ?? "", /factory triage start /);
    assert.match(jobs.get("agent") ?? "", /factory triage agent /);
    assert.match(jobs.get("finish") ?? "", /factory triage finish /);
  });

  it("runs daily and on demand, one Triage at a time", async () => {
    const template = await TEMPLATE.text();

    assert.equal(await TEMPLATE.triggers(), TRIGGERS);
    assert.match(template, /^concurrency: factory-triage$/m);
  });

  it("gives the agent job only read access, no Environment and only the Harness credential", async () => {
    const agentJob = await TEMPLATE.job("agent");

    assert.equal(WorkflowTemplate.settingsOf(agentJob), AGENT_JOB_SETTINGS);
    assert.deepEqual(WorkflowTemplate.secretsIn(agentJob), ["CLAUDE_CODE_OAUTH_TOKEN"]);
  });

  it("gives every job's token only read access by default", async () => {
    const template = await TEMPLATE.text();

    assert.ok(template.includes(TOP_LEVEL_PERMISSIONS));
    assert.equal(WorkflowTemplate.occurrences(template, "permissions:"), 2);
  });

  it("keeps no checkout's credentials on disk", async () => {
    for (const [jobName, job] of await TEMPLATE.jobs()) {
      assert.equal(WorkflowTemplate.occurrences(job, NO_PERSISTED_CREDENTIALS), WorkflowTemplate.occurrences(job, CHECKOUT), `${jobName} persists checkout credentials`);
    }
  });

  it("runs nothing from the Project in the Provider jobs but the factory CLI", async () => {
    for (const jobName of PROVIDER_JOBS) {
      const projectSteps = TriageTemplate.steps(await TEMPLATE.job(jobName)).filter((step) => step.includes("working-directory: project"));
      assert.equal(projectSteps.length, 1, `${jobName} runs more than one step in the Project`);
      assert.match(projectSteps[0] ?? "", new RegExp(`node \\.\\./factory-core/bin/factory triage ${jobName} `));
      assert.doesNotMatch(projectSteps[0] ?? "", /\b(pnpm|npm|npx|yarn|make|bash|sh)\b/, `${jobName} runs Project code`);
    }
  });

  it("names every secret it reads, so no job reads the secrets context whole or by index", async () => {
    for (const [jobName, job] of await TEMPLATE.jobs()) {
      assert.equal(WorkflowTemplate.occurrences(job, "secrets"), WorkflowTemplate.secretsIn(job).length, `${jobName} reads secrets without naming them`);
    }
  });

  it("gives the Provider secrets only to jobs in the default-branch factory Environment", async () => {
    for (const jobName of PROVIDER_JOBS) {
      const job = await TEMPLATE.job(jobName);
      const secrets = WorkflowTemplate.secretsIn(job);
      assert.match(WorkflowTemplate.settingsOf(job), /\n {4}environment: factory\n/, `${jobName} is not in the factory Environment`);
      for (const providerSecret of PROVIDER_SECRETS) assert.ok(secrets.includes(providerSecret), `${jobName} lacks ${providerSecret}`);
      assert.deepEqual(WorkflowTemplate.refsIn(job), [FACTORY_REF_CHECKOUT], `${jobName} checks out more than the Factory`);
    }
  });

  it("hands the Triage input to the agent job as an artifact from the start job", async () => {
    const startJob = await TEMPLATE.job("start");
    const agentJob = await TEMPLATE.job("agent");

    assert.match(startJob, /factory triage start --started-triage "\$RUNNER_TEMP\/started-triage\.json" --input "\$RUNNER_TEMP\/triage-input\/triage-input\.json"\n/);
    assert.match(startJob, /uses: actions\/upload-artifact@v4\n {8}with:\n {10}name: factory-triage-input\n {10}path: \$\{\{ runner\.temp \}\}\/triage-input\n/);
    assert.deepEqual(WorkflowTemplate.downloadedArtifacts(agentJob), ["factory-core", "factory-triage-input"]);
    assert.match(agentJob, /factory triage agent --input "\$RUNNER_TEMP\/triage-input\/triage-input\.json" --handoff "\$RUNNER_TEMP\/handoff"\n/);
  });

  it("finishes from the start job's started Triage and the handoff only, never from the Triage input", async () => {
    const finishJob = await TEMPLATE.job("finish");

    assert.ok(finishJob.includes(`FACTORY_STARTED_TRIAGE: \${{ ${STARTED_TRIAGE_OUTPUT} }}`));
    assert.deepEqual(WorkflowTemplate.downloadedArtifacts(finishJob), ["factory-triage-handoff"]);
    assert.doesNotMatch(finishJob, /triage-input/);
    for (const jobName of PROVIDER_JOBS) {
      const job = await TEMPLATE.job(jobName);
      assert.equal(WorkflowTemplate.occurrences(job, "download-artifact@"), WorkflowTemplate.downloadedArtifacts(job).length, `${jobName} downloads an unnamed artifact`);
    }
    assert.deepEqual(WorkflowTemplate.downloadedArtifacts(await TEMPLATE.job("start")), []);
  });

  it("finishes every started Triage, whatever the agent job's result", async () => {
    const finishJob = await TEMPLATE.job("finish");

    assert.match(WorkflowTemplate.settingsOf(finishJob), /\n {4}if: always\(\) && needs\.start\.outputs\.started_triage != ''\n/);
    assert.match(finishJob, /- name: Receive the handoff\n {8}continue-on-error: true\n {8}uses: actions\/download-artifact@v4\n/);
    assert.ok(finishJob.includes("FACTORY_AGENT_JOB_RESULT: ${{ needs.agent.result }}"));
    assert.match(finishJob, /factory triage finish .* --agent-job-result "\$FACTORY_AGENT_JOB_RESULT"\n/);
  });

  it("uses no Actions cache", async () => {
    const template = await TEMPLATE.text();

    assert.doesNotMatch(template, /^\s+cache:/m);
    assert.doesNotMatch(template, /actions\/cache/);
  });
});
