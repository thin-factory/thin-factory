import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

export class WorkflowTemplate {
  private static readonly JOB_HEADER = /^ {2}([a-z-]+):$/;
  private static readonly TEMPLATES_DIRECTORY = new URL("../../templates/workflows/", import.meta.url);

  readonly fileName: string;
  private readonly templateUrl: URL;

  constructor(fileName: string) {
    this.fileName = fileName;
    this.templateUrl = new URL(fileName, WorkflowTemplate.TEMPLATES_DIRECTORY);
  }

  static async all(): Promise<WorkflowTemplate[]> {
    const fileNames = await readdir(WorkflowTemplate.TEMPLATES_DIRECTORY);
    return fileNames.toSorted().map((fileName) => new WorkflowTemplate(fileName));
  }

  async text(): Promise<string> {
    return readFile(this.templateUrl, "utf8");
  }

  async triggers(): Promise<string> {
    const template = await this.text();
    const triggersStart = template.indexOf("\non:\n") + 1;
    return template.slice(triggersStart, template.indexOf("\n\n", triggersStart));
  }

  async jobs(): Promise<Map<string, string>> {
    const template = await this.text();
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

  async job(name: string): Promise<string> {
    const job = (await this.jobs()).get(name);
    assert.ok(job, `The template has no ${name} job`);
    return job;
  }

  static secretsIn(job: string): string[] {
    return [...job.matchAll(/secrets\.([A-Z_]+)/g)].map((match) => match[1] ?? "");
  }

  static refsIn(job: string): string[] {
    return [...job.matchAll(/^\s+(ref: .*)$/gm)].map((match) => match[1] ?? "");
  }

  static occurrences(job: string, text: string): number {
    return job.split(text).length - 1;
  }

  static settingsOf(job: string): string {
    return job.slice(0, job.indexOf("\n    steps:\n") + "\n    steps:".length);
  }

  static downloadedArtifacts(job: string): string[] {
    return [...job.matchAll(/actions\/download-artifact@v4\n\s+with:\n\s+name: ([a-z-]+)/g)].map((match) => match[1] ?? "");
  }
}
