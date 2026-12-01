import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { BuildHandoff } from "../../src/cli/build-handoff.ts";
import { ProcessRunner } from "../../src/process/process-runner.ts";
import type { AgentBuildReport } from "../../src/steps/build-agent.ts";
import { GitRepositories } from "../support/git-repositories.ts";

const BRANCH = GitRepositories.FACTORY_BRANCH;
const PULL_REQUEST_REPORT: AgentBuildReport = {
  kind: "pull-request",
  branch: BRANCH,
  title: "Let visitors leave kudos",
  decisionBrief: "## Why\n\nVisitors want to say thanks.\n",
};

class Handoffs {
  static async create(projectDirectory: string): Promise<BuildHandoff> {
    const directory = path.join(await mkdtemp(path.join(tmpdir(), "factory-build-handoff-")), "handoff");
    return new BuildHandoff({ directory, projectDirectory, processRunner: new ProcessRunner() });
  }

  static async writeReportText(handoff: BuildHandoff, reportText: string): Promise<void> {
    await mkdir(path.dirname(handoff.reportPath), { recursive: true });
    await writeFile(handoff.reportPath, reportText);
  }

  static async writtenReport(handoff: BuildHandoff): Promise<unknown> {
    return JSON.parse(await readFile(handoff.reportPath, "utf8"));
  }
}

describe("BuildHandoff.write", () => {
  it("writes the report and a bundle holding only the reported branch", async () => {
    const { workingDirectory } = await GitRepositories.withFactoryBranch();
    const handoff = await Handoffs.create(workingDirectory);

    await handoff.write(PULL_REQUEST_REPORT);

    assert.deepEqual(await Handoffs.writtenReport(handoff), PULL_REQUEST_REPORT);
    const branchHead = await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]);
    assert.equal(await GitRepositories.git(workingDirectory, ["bundle", "list-heads", handoff.bundlePath]), `${branchHead} refs/heads/${BRANCH}`);
  });

  it("writes only the report for a failed Build", async () => {
    const { workingDirectory } = await GitRepositories.withFactoryBranch();
    const handoff = await Handoffs.create(workingDirectory);
    const failedReport: AgentBuildReport = { kind: "failed", report: "The schema is missing." };

    await handoff.write(failedReport);

    assert.deepEqual(await Handoffs.writtenReport(handoff), failedReport);
    await assert.rejects(access(handoff.bundlePath));
  });

  it("rejects with git's error when the reported branch does not exist", async () => {
    const { workingDirectory } = await GitRepositories.withFactoryBranch();
    const handoff = await Handoffs.create(workingDirectory);

    await assert.rejects(handoff.write({ ...PULL_REQUEST_REPORT, branch: "factory/FAC-9" }), /Bundling factory\/FAC-9 failed/);
  });
});

describe("BuildHandoff.readReport", () => {
  it("reads back the report it wrote", async () => {
    const { workingDirectory } = await GitRepositories.withFactoryBranch();
    const handoff = await Handoffs.create(workingDirectory);
    await handoff.write(PULL_REQUEST_REPORT);

    assert.deepEqual(await handoff.readReport(), PULL_REQUEST_REPORT);
  });

  it("reads a failed report when the agent job handed off no report", async () => {
    const handoff = await Handoffs.create(tmpdir());

    const report = await handoff.readReport();

    assert.equal(report.kind, "failed");
    assert.match(report.report, /handed off no report/);
  });

  it("reads a failed report carrying the validation error when the report does not match the schema", async () => {
    const handoff = await Handoffs.create(tmpdir());
    await Handoffs.writeReportText(handoff, JSON.stringify({ kind: "pull-request", branch: BRANCH, title: "" }));

    const report = await handoff.readReport();

    assert.equal(report.kind, "failed");
    assert.match(report.report, /title|decisionBrief/);
  });

  it("reads a failed report when the report is not valid JSON", async () => {
    const handoff = await Handoffs.create(tmpdir());
    await Handoffs.writeReportText(handoff, "{ not json");

    const report = await handoff.readReport();

    assert.equal(report.kind, "failed");
    assert.match(report.report, /not valid JSON/);
  });

  it("reads a failed report without a bundle", async () => {
    const handoff = await Handoffs.create(tmpdir());
    const failedReport: AgentBuildReport = { kind: "failed", report: "The schema is missing." };
    await handoff.write(failedReport);

    assert.deepEqual(await handoff.readReport(), failedReport);
  });

  it("reads back a too-large report written without a bundle", async () => {
    const handoff = await Handoffs.create(tmpdir());
    const tooLargeReport: AgentBuildReport = { kind: "too-large", suggestedSplit: "1. Store kudos.\n2. Show kudos." };
    await handoff.write(tooLargeReport);

    assert.deepEqual(await handoff.readReport(), tooLargeReport);
    await assert.rejects(access(handoff.bundlePath));
  });

  it("reads a failed report for a pull-request report without a bundle", async () => {
    const handoff = await Handoffs.create(tmpdir());
    await Handoffs.writeReportText(handoff, JSON.stringify(PULL_REQUEST_REPORT));

    const report = await handoff.readReport();

    assert.equal(report.kind, "failed");
    assert.match(report.report, /branch\.bundle/);
  });

  it("reads a failed report for a pull-request report with a directory in place of the bundle", async () => {
    const handoff = await Handoffs.create(tmpdir());
    await Handoffs.writeReportText(handoff, JSON.stringify(PULL_REQUEST_REPORT));
    await mkdir(handoff.bundlePath);

    const report = await handoff.readReport();

    assert.equal(report.kind, "failed");
    assert.match(report.report, /branch\.bundle is not a regular file/);
  });

  it("reads a failed report for a pull-request report with a symbolic link in place of the bundle", async () => {
    const { workingDirectory } = await GitRepositories.withFactoryBranch();
    const handoff = await Handoffs.create(tmpdir());
    await Handoffs.writeReportText(handoff, JSON.stringify(PULL_REQUEST_REPORT));
    await symlink(path.join(workingDirectory, ".git"), handoff.bundlePath);

    const report = await handoff.readReport();

    assert.equal(report.kind, "failed");
    assert.match(report.report, /branch\.bundle is not a regular file/);
  });
});
