import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowTemplate } from "../support/workflow-template.ts";

const TEMPLATE = new WorkflowTemplate("factory-main-moved.yml");
const TRIGGERS = ["on:", "  push:", "    branches: [main]"].join("\n");
const HEADER = ["name: Factory Main Moved", "", "on:", "  push:", "    branches: [main]", "", "concurrency: factory-main-moved", "", "permissions:", "  contents: read", "", "jobs:"].join("\n");
const JOB_SETTINGS = ["  update:", "    runs-on: ubuntu-latest", "    environment: factory", "    timeout-minutes: 15", "    steps:"].join("\n");
const EXPECTED_STEPS = [
  [
    "name: Require a pinned Factory ref",
    "        env:",
    "          FACTORY_REF: ${{ vars.FACTORY_REF }}",
    "        run: |",
    '          if [ -z "$FACTORY_REF" ]; then',
    '            echo "::error::Set the FACTORY_REF repository variable to the Factory ref this Project runs."',
    "            exit 1",
    "          fi",
  ],
  ["name: Check out the Project", "        uses: actions/checkout@v4", "        with:", "          path: project", "          persist-credentials: false"],
  [
    "name: Check out the Factory",
    "        uses: actions/checkout@v4",
    "        with:",
    "          repository: mohasarc/factory",
    "          ref: ${{ vars.FACTORY_REF }}",
    "          path: factory-core",
    "          persist-credentials: false",
    "          token: ${{ secrets.FACTORY_GITHUB_TOKEN }}",
  ],
  ["uses: pnpm/action-setup@v4", "        with:", "          package_json_file: factory-core/package.json"],
  ["uses: actions/setup-node@v4", "        with:", "          node-version: 24"],
  ["name: Install the Factory", "        working-directory: factory-core", "        run: pnpm install --frozen-lockfile --prod"],
  [
    "name: Update the waiting Factory PRs",
    "        working-directory: project",
    "        env:",
    "          LINEAR_API_KEY: ${{ secrets.LINEAR_API_KEY }}",
    "          FACTORY_GITHUB_TOKEN: ${{ secrets.FACTORY_GITHUB_TOKEN }}",
    "        run: node ../factory-core/bin/factory main-moved",
  ],
].map((lines) => lines.join("\n"));

class MainMovedTemplate {
  static async header(): Promise<string> {
    const template = await TEMPLATE.text();
    const uncommented = template
      .split("\n")
      .filter((line) => !line.startsWith("#"))
      .join("\n");
    return uncommented.slice(0, uncommented.indexOf("\njobs:\n") + "\njobs:".length);
  }

  static steps(job: string): string[] {
    return job
      .slice(job.indexOf("\n    steps:\n") + "\n    steps:\n".length)
      .split(/^ {6}- /m)
      .slice(1)
      .map((step) => step.trimEnd());
  }
}

describe("templates/workflows/factory-main-moved.yml", () => {
  it("runs factory main-moved in one job", async () => {
    const jobs = await TEMPLATE.jobs();

    assert.deepEqual([...jobs.keys()], ["update"]);
    assert.match(jobs.get("update") ?? "", /\n {8}run: node \.\.\/factory-core\/bin\/factory main-moved\n/);
  });

  it("runs on every push to main, one run at a time, never on a PR event, with no workflow-level env or defaults", async () => {
    const template = await TEMPLATE.text();

    assert.equal(await TEMPLATE.triggers(), TRIGGERS);
    assert.doesNotMatch(template, /pull_request|workflow_run|issue_comment/);
    assert.equal(await MainMovedTemplate.header(), HEADER);
    assert.doesNotMatch(template, /cancel-in-progress/);
  });

  it("gives its token only read access and runs in the default-branch factory Environment", async () => {
    const template = await TEMPLATE.text();
    const updateJob = await TEMPLATE.job("update");

    assert.equal(WorkflowTemplate.occurrences(template, "permissions:"), 1);
    assert.equal(WorkflowTemplate.settingsOf(updateJob), JOB_SETTINGS);
  });

  it("names every secret it reads, and only the Provider secrets", async () => {
    const template = await TEMPLATE.text();
    const updateJob = await TEMPLATE.job("update");

    assert.deepEqual(WorkflowTemplate.secretsIn(updateJob), ["FACTORY_GITHUB_TOKEN", "LINEAR_API_KEY", "FACTORY_GITHUB_TOKEN"]);
    assert.equal(WorkflowTemplate.occurrences(template, "secrets"), WorkflowTemplate.secretsIn(template).length);
  });

  it("checks out only the default-branch Project and the pinned Factory, keeping no checkout's credentials", async () => {
    const updateJob = await TEMPLATE.job("update");

    assert.deepEqual(WorkflowTemplate.refsIn(updateJob), ["ref: ${{ vars.FACTORY_REF }}"]);
    assert.equal(WorkflowTemplate.occurrences(updateJob, "persist-credentials: false"), WorkflowTemplate.occurrences(updateJob, "uses: actions/checkout@"));
    assert.doesNotMatch(updateJob, /head_sha|\.head\.|git fetch|git checkout|gh pr |download-artifact/);
  });

  it("runs exactly the Factory's own steps, so no step runs Project code next to the Provider secrets", async () => {
    const updateJob = await TEMPLATE.job("update");

    assert.deepEqual(MainMovedTemplate.steps(updateJob), EXPECTED_STEPS);
  });

  it("uses no Actions cache", async () => {
    const template = await TEMPLATE.text();

    assert.doesNotMatch(template, /^\s+cache:/m);
    assert.doesNotMatch(template, /actions\/cache/);
  });
});
