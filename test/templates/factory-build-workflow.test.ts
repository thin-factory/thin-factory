import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const TEMPLATE_URL = new URL("../../templates/workflows/factory-build.yml", import.meta.url);
const PROVIDER_SECRETS = ["LINEAR_API_KEY", "FACTORY_GITHUB_TOKEN"];
const PROVIDER_JOBS = ["start", "finish"];
const HARNESS_SECRET_REFERENCE = "secrets.CLAUDE_CODE_OAUTH_TOKEN";
const STARTED_BUILD_FROM_START = "FACTORY_STARTED_BUILD: ${{ needs.start.outputs.started_build }}";
const AGENT_JOB_SETTINGS = [
  "  agent:",
  "    needs: start",
  "    if: needs.start.outputs.started_build != ''",
  "    runs-on: ubuntu-latest",
  "    timeout-minutes: 120",
  "    permissions:",
  "      contents: read",
  "    steps:",
].join("\n");

class WorkflowTemplate {
  private static readonly JOB_HEADER = /^ {2}([a-z-]+):$/;

  static async text(): Promise<string> {
    return readFile(TEMPLATE_URL, "utf8");
  }

  static async jobs(): Promise<Map<string, string>> {
    const template = await WorkflowTemplate.text();
    const jobsSection = template.slice(template.indexOf("\njobs:\n"));
    const jobs = new Map<string, string>();
    let currentJob: string | undefined;
    for (const line of jobsSection.split("\n")) {
      const jobName = WorkflowTemplate.JOB_HEADER.exec(line)?.[1];
      if (jobName !== undefined) currentJob = jobName;
      if (currentJob !== undefined) jobs.set(currentJob, `${jobs.get(currentJob) ?? ""}${line}\n`);
    }
    return jobs;
  }

  static async job(name: string): Promise<string> {
    const job = (await WorkflowTemplate.jobs()).get(name);
    assert.ok(job, `The template has no ${name} job`);
    return job;
  }

  static secretsIn(job: string): string[] {
    return [...job.matchAll(/secrets\.([A-Z_]+)/g)].map((match) => match[1] ?? "");
  }

  static settingsOf(job: string): string {
    return job.slice(0, job.indexOf("\n    steps:\n") + "\n    steps:".length);
  }

  static downloadedArtifacts(job: string): string[] {
    return [...job.matchAll(/actions\/download-artifact@v4\n\s+with:\n\s+name: ([a-z-]+)/g)].map((match) => match[1] ?? "");
  }
}

describe("templates/workflows/factory-build.yml", () => {
  it("runs the Build as start, agent and finish jobs", async () => {
    const jobs = await WorkflowTemplate.jobs();

    assert.deepEqual([...jobs.keys()], ["start", "agent", "finish"]);
    assert.match(jobs.get("start") ?? "", /factory build start /);
    assert.match(jobs.get("agent") ?? "", /factory build agent /);
    assert.match(jobs.get("finish") ?? "", /factory build finish /);
  });

  it("gives the agent job only read access, no Environment and only the Harness credential", async () => {
    const agentJob = await WorkflowTemplate.job("agent");

    assert.equal(WorkflowTemplate.settingsOf(agentJob), AGENT_JOB_SETTINGS);
    assert.equal(agentJob.split("secrets").length - 1, agentJob.split(HARNESS_SECRET_REFERENCE).length - 1);
    assert.deepEqual(WorkflowTemplate.secretsIn(agentJob), ["CLAUDE_CODE_OAUTH_TOKEN"]);
  });

  it("gives the Provider secrets only to jobs in the default-branch factory Environment", async () => {
    for (const jobName of PROVIDER_JOBS) {
      const job = await WorkflowTemplate.job(jobName);
      const secrets = WorkflowTemplate.secretsIn(job);
      assert.match(WorkflowTemplate.settingsOf(job), /\n {4}environment: factory\n/, `${jobName} is not in the factory Environment`);
      for (const providerSecret of PROVIDER_SECRETS) assert.ok(secrets.includes(providerSecret), `${jobName} lacks ${providerSecret}`);
    }
  });

  it("hands the started Build to the agent and finish jobs only through the start job's outputs", async () => {
    const agentJob = await WorkflowTemplate.job("agent");
    const finishJob = await WorkflowTemplate.job("finish");

    assert.ok(agentJob.includes(STARTED_BUILD_FROM_START));
    assert.ok(finishJob.includes(STARTED_BUILD_FROM_START));
    assert.deepEqual(WorkflowTemplate.downloadedArtifacts(finishJob), ["factory-build-handoff"]);
  });

  it("finishes every started Build, whatever the agent job's result", async () => {
    const finishJob = await WorkflowTemplate.job("finish");

    assert.match(WorkflowTemplate.settingsOf(finishJob), /\n {4}if: always\(\) && needs\.start\.outputs\.started_build != ''\n/);
    assert.match(finishJob, /- name: Receive the handoff\n {8}continue-on-error: true\n {8}uses: actions\/download-artifact@v4\n/);
    assert.ok(finishJob.includes("FACTORY_AGENT_JOB_RESULT: ${{ needs.agent.result }}"));
    assert.match(finishJob, /factory build finish .* --agent-job-result "\$FACTORY_AGENT_JOB_RESULT"\n/);
  });

  it("uses no Actions cache", async () => {
    const template = await WorkflowTemplate.text();

    assert.doesNotMatch(template, /^\s+cache:/m);
    assert.doesNotMatch(template, /actions\/cache/);
  });
});
