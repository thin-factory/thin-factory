import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { WorkflowTemplate } from "../support/workflow-template.ts";

type YamlMapping = Readonly<Record<string, unknown>>;

interface AllowedRunLine {
  readonly pattern: RegExp;
  readonly workingDirectory?: string;
}

interface ProviderJobContext {
  readonly templateStep: string;
  readonly jobName: string;
  readonly name: string;
}

interface ParsedTemplate {
  readonly fileName: string;
  readonly workflow: YamlMapping;
  readonly jobs: ReadonlyMap<string, YamlMapping>;
}

const PROVIDER_SECRETS = ["LINEAR_API_KEY", "FACTORY_GITHUB_TOKEN"];
const AGENT_SECRETS = ["CLAUDE_CODE_OAUTH_TOKEN"];
const TOP_LEVEL_KEYS = ["name", "on", "concurrency", "permissions", "jobs"];
const PROVIDER_JOB_KEYS = ["runs-on", "environment", "timeout-minutes", "outputs", "needs", "if", "steps"];
const PROVIDER_STEP_KEYS = ["name", "id", "if", "uses", "with", "env", "run", "working-directory", "continue-on-error"];
const PROVIDER_WORKING_DIRECTORIES = ["project", "factory-core"];
const PROVIDER_ENV_NAMES = [
  ...PROVIDER_SECRETS,
  "FACTORY_REF",
  "FACTORY_PULL_REQUEST",
  "FACTORY_STARTED_BUILD",
  "FACTORY_STARTED_GATE",
  "FACTORY_STARTED_TRIAGE",
  "FACTORY_AGENT_JOB_RESULT",
];
const EXPRESSION = /^\$\{\{ [^}]+ \}\}$/;
const CHECKOUT_ACTION = "actions/checkout@v4";
const CHECKOUT_INPUTS = ["path", "persist-credentials", "repository", "ref", "token"];
const FACTORY_CHECKOUT = { repository: "mohasarc/factory", ref: "${{ vars.FACTORY_REF }}", token: "${{ secrets.FACTORY_GITHUB_TOKEN }}" };
const ARTIFACT_NAME = /^[a-z-]+$/;
const RUNNER_TEMP_PATH = /^\$\{\{ runner\.temp \}\}\/[a-z-]+$/;
const DAY_COUNT = /^\d+$/;
const FACTORY_CORE_UPLOAD = "factory-core\n!factory-core/.git\n!factory-core/node_modules";
const PROVIDER_ACTION_INPUTS: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  "pnpm/action-setup@v4": { package_json_file: /^factory-core\/package\.json$/ },
  "actions/setup-node@v4": { "node-version": /^\d+$/ },
  "actions/upload-artifact@v4": { name: ARTIFACT_NAME, path: RUNNER_TEMP_PATH, "retention-days": DAY_COUNT },
  "actions/download-artifact@v4": { name: ARTIFACT_NAME, path: RUNNER_TEMP_PATH },
};
const FACTORY_CLI_LINE = /^node \.\.\/factory-core\/bin\/factory ([a-z-]+)(?: ([a-z-]+))?(?: --[a-z-]+ "\$[A-Z_]+(?:\/[a-z0-9.-]+)*")*$/;
const ALLOWED_PROVIDER_RUN_LINES: readonly AllowedRunLine[] = [
  { pattern: /^if \[ -z "\$FACTORY_REF" \]; then$/ },
  { pattern: /^echo "::error::Set the FACTORY_REF repository variable to the Factory ref this Project runs\."$/ },
  { pattern: /^exit 1$/ },
  { pattern: /^fi$/ },
  { pattern: /^pnpm install --frozen-lockfile --prod$/, workingDirectory: "factory-core" },
  { pattern: FACTORY_CLI_LINE, workingDirectory: "project" },
  { pattern: /^mkdir -p "\$RUNNER_TEMP\/[a-z-]+"$/, workingDirectory: "project" },
  { pattern: /^printf '%s\\n' "\$FACTORY_STARTED_[A-Z]+" > "\$RUNNER_TEMP\/started-[a-z]+\.json"$/, workingDirectory: "project" },
  { pattern: /^if \[ -f "\$RUNNER_TEMP\/started-[a-z]+\.json" \]; then$/, workingDirectory: "project" },
  { pattern: /^echo "started_[a-z]+=\$\(cat "\$RUNNER_TEMP\/started-[a-z]+\.json"\)" >> "\$GITHUB_OUTPUT"$/, workingDirectory: "project" },
];
const TRIGGERS = ["schedule", "workflow_dispatch", "workflow_run", "pull_request_target", "issue_comment", "push", "pull_request_review"];
const TRIGGER_FILTERS = ["branches", "types", "workflows"];
const PROVIDER_FORBIDDEN_TRIGGERS = ["pull_request", "pull_request_review"];
const READ_ONLY_PERMISSIONS = [{}, { contents: "read" }];
const SECRET_REFERENCE = /secrets\.([A-Z_]+)/g;

class ParsedYaml {
  static mapping(value: unknown, name: string): YamlMapping {
    assert.ok(typeof value === "object" && value !== null && !Array.isArray(value), `${name} is not a mapping`);
    return value as YamlMapping;
  }

  static list(value: unknown, name: string): readonly unknown[] {
    assert.ok(Array.isArray(value), `${name} is not a list`);
    return value as readonly unknown[];
  }

  static text(value: unknown, name: string): string {
    assert.equal(typeof value, "string", `${name} is not a string`);
    return value as string;
  }

  static scalar(value: unknown, name: string): string {
    const isScalar = typeof value === "string" || typeof value === "number" || typeof value === "boolean";
    assert.ok(isScalar, `${name} is not a scalar`);
    return String(value);
  }

  static assertKeys(mapping: YamlMapping, allowedKeys: readonly string[], name: string): void {
    for (const key of Object.keys(mapping)) assert.ok(allowedKeys.includes(key), `${name} sets ${key}`);
  }

  static strings(value: unknown): string[] {
    if (typeof value === "string") return [value];
    if (Array.isArray(value)) return value.flatMap((item) => ParsedYaml.strings(item));
    if (typeof value === "object" && value !== null) return Object.entries(value).flatMap(([key, item]) => [key, ...ParsedYaml.strings(item)]);
    return [];
  }

  static secretsIn(value: unknown): string[] {
    return ParsedYaml.strings(value).flatMap((text) => [...text.matchAll(SECRET_REFERENCE)].map((match) => match[1] ?? ""));
  }

  static secretMentions(value: unknown): number {
    return ParsedYaml.strings(value).reduce((count, text) => count + text.split("secrets").length - 1, 0);
  }
}

class TemplateRules {
  private static readonly TEMPLATE_STEP = /^factory-([a-z-]+)\.yml$/;

  static async parsedTemplates(): Promise<ParsedTemplate[]> {
    const templates = await WorkflowTemplate.all();
    return Promise.all(
      templates.map(async (template) => {
        const workflow = ParsedYaml.mapping(parse(await template.text(), { strict: true, uniqueKeys: true }), template.fileName);
        const jobsMapping = ParsedYaml.mapping(workflow.jobs, `${template.fileName} jobs`);
        const jobs = new Map(Object.entries(jobsMapping).map(([jobName, job]) => [jobName, ParsedYaml.mapping(job, `${template.fileName} ${jobName}`)]));
        return { fileName: template.fileName, workflow, jobs };
      }),
    );
  }

  static templateStepOf(fileName: string): string {
    const step = TemplateRules.TEMPLATE_STEP.exec(fileName)?.[1];
    assert.ok(step, `${fileName} is not named factory-<step>.yml`);
    return step;
  }

  static triggersOf(template: ParsedTemplate): string[] {
    const triggers = ParsedYaml.mapping(template.workflow.on, `${template.fileName} on`);
    for (const [trigger, settings] of Object.entries(triggers)) {
      const name = `${template.fileName} on.${trigger}`;
      assert.ok(TRIGGERS.includes(trigger), `${template.fileName} triggers on ${trigger}`);
      if (trigger === "schedule") {
        for (const schedule of ParsedYaml.list(settings, name)) {
          const cron = ParsedYaml.mapping(schedule, name);
          ParsedYaml.assertKeys(cron, ["cron"], name);
          ParsedYaml.text(cron.cron, `${name} cron`);
        }
        continue;
      }
      if (settings === null) continue;
      const filters = ParsedYaml.mapping(settings, name);
      ParsedYaml.assertKeys(filters, TRIGGER_FILTERS, name);
      for (const [filter, values] of Object.entries(filters)) {
        for (const value of ParsedYaml.list(values, `${name}.${filter}`)) ParsedYaml.text(value, `${name}.${filter}`);
      }
    }
    return Object.keys(triggers);
  }

  static assertReadOnlyPermissions(permissions: unknown, name: string): void {
    const isReadOnly = READ_ONLY_PERMISSIONS.some((allowed) => JSON.stringify(allowed) === JSON.stringify(permissions));
    assert.ok(isReadOnly, `${name} grants ${JSON.stringify(permissions)}`);
  }

  static isProviderJob(job: YamlMapping): boolean {
    const readsProviderSecret = ParsedYaml.secretsIn(job).some((secret) => PROVIDER_SECRETS.includes(secret));
    return "environment" in job || readsProviderSecret;
  }

  static stepsOf(job: YamlMapping, name: string): YamlMapping[] {
    return ParsedYaml.list(job.steps, `${name} steps`).map((step, index) => ParsedYaml.mapping(step, `${name} step ${String(index + 1)}`));
  }
}

class ProviderJobRules {
  static assertJob(job: YamlMapping, context: ProviderJobContext): void {
    ParsedYaml.assertKeys(job, PROVIDER_JOB_KEYS, context.name);
    assert.equal(job.environment, "factory", `${context.name} is not in the factory Environment`);
    ParsedYaml.text(job["runs-on"], `${context.name} runs-on`);
    for (const key of ["runs-on", "if"]) if (key in job) ParsedYaml.text(job[key], `${context.name} ${key}`);
    if ("timeout-minutes" in job) assert.equal(typeof job["timeout-minutes"], "number", `${context.name} timeout-minutes`);
    if ("needs" in job) ProviderJobRules.assertNeeds(job.needs, context.name);
    if ("outputs" in job) {
      for (const [output, value] of Object.entries(ParsedYaml.mapping(job.outputs, `${context.name} outputs`))) {
        assert.match(ParsedYaml.text(value, `${context.name} outputs.${output}`), EXPRESSION, `${context.name} outputs.${output}`);
      }
    }
    TemplateRules.stepsOf(job, context.name).forEach((step, index) => {
      ProviderJobRules.assertStep(step, { ...context, name: `${context.name} step ${String(index + 1)}` });
    });
  }

  private static assertNeeds(needs: unknown, name: string): void {
    if (typeof needs === "string") return;
    for (const need of ParsedYaml.list(needs, `${name} needs`)) ParsedYaml.text(need, `${name} needs`);
  }

  private static assertStep(step: YamlMapping, context: ProviderJobContext): void {
    ParsedYaml.assertKeys(step, PROVIDER_STEP_KEYS, context.name);
    for (const key of ["name", "id", "if"]) if (key in step) ParsedYaml.text(step[key], `${context.name} ${key}`);
    if ("continue-on-error" in step) assert.equal(typeof step["continue-on-error"], "boolean", `${context.name} continue-on-error`);
    const workingDirectory = "working-directory" in step ? ParsedYaml.text(step["working-directory"], `${context.name} working-directory`) : undefined;
    const isKnownDirectory = workingDirectory === undefined || PROVIDER_WORKING_DIRECTORIES.includes(workingDirectory);
    assert.ok(isKnownDirectory, `${context.name} runs in ${String(workingDirectory)}`);
    if ("env" in step) ProviderJobRules.assertEnv(step.env, context.name);
    const usesAction = "uses" in step;
    assert.notEqual(usesAction, "run" in step, `${context.name} must either use an action or run a script`);
    if (usesAction) {
      ProviderJobRules.assertAction(ParsedYaml.text(step.uses, `${context.name} uses`), step.with, context.name);
      return;
    }
    assert.ok(!("with" in step), `${context.name} sets with on a script`);
    ProviderJobRules.assertScript(ParsedYaml.text(step.run, `${context.name} run`), workingDirectory, context);
  }

  private static assertEnv(env: unknown, name: string): void {
    for (const [variable, value] of Object.entries(ParsedYaml.mapping(env, `${name} env`))) {
      assert.ok(PROVIDER_ENV_NAMES.includes(variable), `${name} sets ${variable}`);
      assert.match(ParsedYaml.text(value, `${name} env.${variable}`), EXPRESSION, `${name} sets ${variable}`);
    }
  }

  private static assertAction(action: string, withValue: unknown, name: string): void {
    const inputs = withValue === undefined ? {} : ParsedYaml.mapping(withValue, `${name} with`);
    if (action === CHECKOUT_ACTION) {
      ProviderJobRules.assertCheckout(inputs, name);
      return;
    }
    const allowedInputs = PROVIDER_ACTION_INPUTS[action];
    assert.ok(allowedInputs, `${name} uses ${action}`);
    assert.deepEqual(Object.keys(inputs).toSorted(), Object.keys(allowedInputs).toSorted(), `${name} must set exactly these inputs of ${action}`);
    for (const [input, value] of Object.entries(inputs)) {
      const allowedValue = allowedInputs[input];
      assert.ok(allowedValue, `${name} sets ${input}`);
      const text = ParsedYaml.scalar(value, `${name} with.${input}`);
      const isFactoryCoreUpload = action === "actions/upload-artifact@v4" && input === "path" && text.trim() === FACTORY_CORE_UPLOAD;
      if (isFactoryCoreUpload) continue;
      assert.match(text, allowedValue, `${name} sets ${input} to ${text}`);
    }
  }

  private static assertCheckout(inputs: YamlMapping, name: string): void {
    ParsedYaml.assertKeys(inputs, CHECKOUT_INPUTS, name);
    for (const [input, value] of Object.entries(inputs)) ParsedYaml.scalar(value, `${name} with.${input}`);
    assert.equal(inputs["persist-credentials"], false, `${name} keeps its credentials`);
    const path = ParsedYaml.text(inputs.path, `${name} with.path`);
    if ("repository" in inputs) {
      assert.equal(path, "factory-core", `${name} checks out the Factory outside factory-core`);
      assert.deepEqual({ repository: inputs.repository, ref: inputs.ref, token: inputs.token }, FACTORY_CHECKOUT, `${name} checks out another Factory`);
      return;
    }
    assert.equal(path, "project", `${name} checks out the Project outside project`);
    assert.deepEqual(Object.keys(inputs).toSorted(), ["path", "persist-credentials"], `${name} checks out another ref of the Project`);
  }

  private static assertScript(script: string, workingDirectory: string | undefined, context: ProviderJobContext): void {
    const lines = script.split("\n").map((line) => line.trim());
    for (const line of lines.filter((scriptLine) => scriptLine !== "")) {
      const allowed = ALLOWED_PROVIDER_RUN_LINES.find((allowedLine) => allowedLine.pattern.test(line));
      assert.ok(allowed, `${context.name} runs ${line}`);
      const runsInItsDirectory = allowed.workingDirectory === undefined || allowed.workingDirectory === workingDirectory;
      assert.ok(runsInItsDirectory, `${context.name} runs ${line} in ${workingDirectory ?? "the workspace"}`);
      if (allowed.pattern === FACTORY_CLI_LINE) ProviderJobRules.assertOwnCommand(line, context);
    }
  }

  private static assertOwnCommand(line: string, context: ProviderJobContext): void {
    const match = FACTORY_CLI_LINE.exec(line);
    assert.ok(match, `${context.name} runs ${line}`);
    const command = match[1];
    const subcommand = match[2];
    assert.equal(command, context.templateStep, `${context.name} runs factory ${String(command)}`);
    const runsItsOwnJob = subcommand === undefined || subcommand === context.jobName;
    assert.ok(runsItsOwnJob, `${context.name} runs factory ${command} ${String(subcommand)}`);
  }
}

describe("templates/workflows/*.yml", () => {
  it("are all checked here", async () => {
    const fileNames = (await WorkflowTemplate.all()).map((template) => template.fileName);

    assert.deepEqual(fileNames, [
      "factory-build.yml",
      "factory-gate.yml",
      "factory-main-moved.yml",
      "factory-owner-decision.yml",
      "factory-owner-review.yml",
      "factory-triage.yml",
    ]);
  });

  it("set only a name, triggers, concurrency, read-only permissions and jobs at the top level, so no workflow-level env or defaults reach a job", async () => {
    for (const template of await TemplateRules.parsedTemplates()) {
      ParsedYaml.assertKeys(template.workflow, TOP_LEVEL_KEYS, template.fileName);
      for (const key of ["name", "concurrency"]) if (key in template.workflow) ParsedYaml.text(template.workflow[key], `${template.fileName} ${key}`);
    }
  });

  it("give no job's token more than read access to contents", async () => {
    for (const template of await TemplateRules.parsedTemplates()) {
      const setsWorkflowPermissions = "permissions" in template.workflow;
      if (setsWorkflowPermissions) TemplateRules.assertReadOnlyPermissions(template.workflow.permissions, template.fileName);
      for (const [jobName, job] of template.jobs) {
        const name = `${template.fileName} ${jobName}`;
        assert.ok(setsWorkflowPermissions || "permissions" in job, `${name} falls back to the repository's default token permissions`);
        if ("permissions" in job) TemplateRules.assertReadOnlyPermissions(job.permissions, name);
      }
    }
  });

  it("give LINEAR_API_KEY and FACTORY_GITHUB_TOKEN only to jobs in the factory Environment", async () => {
    for (const template of await TemplateRules.parsedTemplates()) {
      for (const [jobName, job] of template.jobs) {
        const readsProviderSecret = ParsedYaml.secretsIn(job).some((secret) => PROVIDER_SECRETS.includes(secret));
        if (readsProviderSecret) assert.equal(job.environment, "factory", `${template.fileName} ${jobName}`);
      }
    }
  });

  it("give a job outside the factory Environment no secret but CLAUDE_CODE_OAUTH_TOKEN, and name every secret read", async () => {
    for (const template of await TemplateRules.parsedTemplates()) {
      assert.equal(ParsedYaml.secretMentions(template.workflow), ParsedYaml.secretsIn(template.workflow).length, `${template.fileName} reads secrets without naming them`);
      for (const [jobName, job] of template.jobs) {
        if (TemplateRules.isProviderJob(job)) continue;
        for (const secret of ParsedYaml.secretsIn(job)) assert.ok(AGENT_SECRETS.includes(secret), `${template.fileName} ${jobName} reads ${secret}`);
      }
    }
  });

  it("declare only known triggers, with known filters", async () => {
    for (const template of await TemplateRules.parsedTemplates()) TemplateRules.triggersOf(template);
  });

  it("never run a factory Environment job on a pull_request or pull_request_review trigger, which run outside the default branch", async () => {
    for (const template of await TemplateRules.parsedTemplates()) {
      const hasProviderJob = [...template.jobs.values()].some((job) => TemplateRules.isProviderJob(job));
      if (!hasProviderJob) continue;
      const triggers = TemplateRules.triggersOf(template);
      for (const trigger of PROVIDER_FORBIDDEN_TRIGGERS) assert.ok(!triggers.includes(trigger), `${template.fileName} triggers on ${trigger}`);
    }
  });

  it("run only the Factory's own steps in a factory Environment job, so no Project code runs next to the Provider secrets", async () => {
    for (const template of await TemplateRules.parsedTemplates()) {
      for (const [jobName, job] of template.jobs) {
        if (!TemplateRules.isProviderJob(job)) continue;
        const context = { templateStep: TemplateRules.templateStepOf(template.fileName), jobName, name: `${template.fileName} ${jobName}` };
        ProviderJobRules.assertJob(job, context);
      }
    }
  });

  it("keep no checkout's credentials on disk", async () => {
    for (const template of await TemplateRules.parsedTemplates()) {
      for (const [jobName, job] of template.jobs) {
        const name = `${template.fileName} ${jobName}`;
        for (const step of TemplateRules.stepsOf(job, name)) {
          const action = typeof step.uses === "string" ? step.uses : "";
          if (!action.startsWith("actions/checkout@")) continue;
          assert.equal(action, CHECKOUT_ACTION, `${name} uses ${action}`);
          assert.equal(ParsedYaml.mapping(step.with, `${name} with`)["persist-credentials"], false, `${name} keeps its checkout credentials`);
        }
      }
    }
  });

  it("use no Actions cache", async () => {
    for (const template of await TemplateRules.parsedTemplates()) {
      const texts = ParsedYaml.strings(template.workflow);
      assert.ok(!texts.some((text) => text.startsWith("actions/cache")), `${template.fileName} uses actions/cache`);
      assert.ok(!texts.includes("cache") && !texts.includes("cache-dependency-path"), `${template.fileName} sets a cache input`);
    }
  });
});
