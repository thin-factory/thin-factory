import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const TEMPLATE_URL = new URL("../../templates/workflows/factory-build.yml", import.meta.url);

export class WorkflowTemplate {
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
