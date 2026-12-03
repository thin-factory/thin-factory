import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parse as parseYaml } from "yaml";
import { GithubWorkflowGenerator } from "../../src/entries/github-workflow-generator.ts";
import { STEP_NAMES } from "../../src/routing/factory-event.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

interface WorkflowDispatchInput {
  readonly type: string;
  readonly required: boolean;
  readonly options?: readonly string[];
}

interface WorkflowStep {
  readonly name?: string;
  readonly id?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, string | number | boolean>>;
  readonly "working-directory"?: string;
}

interface WorkflowJob {
  readonly needs?: string;
  readonly if?: string;
  readonly strategy?: { readonly "fail-fast": boolean; readonly matrix: { readonly step: string } };
  readonly concurrency?: { readonly group: string; readonly "cancel-in-progress": boolean };
  readonly "timeout-minutes": number;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly steps: readonly WorkflowStep[];
}

interface GeneratedWorkflow {
  readonly name: string;
  readonly permissions: Readonly<Record<string, string>>;
  readonly jobs: { readonly route: WorkflowJob; readonly run: WorkflowJob };
  readonly on: {
    readonly schedule: readonly { readonly cron: string }[];
    readonly workflow_dispatch: { readonly inputs: { readonly step: WorkflowDispatchInput; readonly issue: WorkflowDispatchInput } };
    readonly workflow_run?: { readonly workflows: readonly string[]; readonly types: readonly string[] };
    readonly pull_request: { readonly types: readonly string[] };
    readonly pull_request_review: { readonly types: readonly string[] };
    readonly issue_comment: { readonly types: readonly string[] };
  };
}

class GeneratedWorkflowOf {
  static async config(configText: string): Promise<GeneratedWorkflow> {
    const projectDirectory = await ConfiguredProject.withConfig(configText);
    const config = await ConfiguredProject.validConfigOf(projectDirectory);
    const thinFactoryVersion = config.thinFactoryVersion ?? "";
    return parseYaml(GithubWorkflowGenerator.generate({ ...config, thinFactoryVersion })) as GeneratedWorkflow;
  }
}

const PINNED_CONFIG = "thin_factory_version: v0.1.0\n";

describe("GithubWorkflowGenerator.generate triggers", () => {
  it("fires one cron per schedule in the config", async () => {
    const workflow = await GeneratedWorkflowOf.config(`${PINNED_CONFIG}schedules: { triage: '0 6 * * *', build: '0 * * * *', nightly: '30 2 * * *' }\n`);

    assert.deepEqual(workflow.on.schedule, [{ cron: "0 6 * * *" }, { cron: "0 * * * *" }, { cron: "30 2 * * *" }]);
  });

  it("lets the Owner dispatch any routed Step with an optional Issue", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const inputs = workflow.on.workflow_dispatch.inputs;
    assert.deepEqual(inputs.step.options, STEP_NAMES);
    assert.equal(inputs.step.type, "choice");
    assert.equal(inputs.step.required, true);
    assert.equal(inputs.issue.type, "string");
    assert.equal(inputs.issue.required, false);
  });
});

describe("GithubWorkflowGenerator.generate PR and default-branch triggers", () => {
  it("subscribes to exactly the native events GithubActionsEntry converts", async () => {
    const withoutCi = await GeneratedWorkflowOf.config(PINNED_CONFIG);
    const withCi = await GeneratedWorkflowOf.config(`${PINNED_CONFIG}ci_workflows: [CI]\n`);

    const convertedEvents = ["issue_comment", "pull_request", "pull_request_review", "push", "schedule", "workflow_dispatch"];
    assert.deepEqual(Object.keys(withoutCi.on).sort(), convertedEvents);
    assert.deepEqual(Object.keys(withCi.on).sort(), [...convertedEvents, "workflow_run"]);
  });

  it("fires only for the PR actions the Entry converts", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    assert.deepEqual(workflow.on.pull_request, { types: ["opened", "reopened", "synchronize", "closed"] });
    assert.deepEqual(workflow.on.pull_request_review, { types: ["submitted"] });
    assert.deepEqual(workflow.on.issue_comment, { types: ["created"] });
  });
});

describe("GithubWorkflowGenerator.generate CI trigger", () => {
  it("fires when one of the Project's CI workflows completes", async () => {
    const workflow = await GeneratedWorkflowOf.config(`${PINNED_CONFIG}ci_workflows: [CI, E2E]\n`);

    assert.deepEqual(workflow.on.workflow_run, { workflows: ["CI", "E2E"], types: ["completed"] });
  });

  it("subscribes to no CI run when the Project lists no CI workflows", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    assert.equal("workflow_run" in workflow.on, false);
  });
});

class WorkflowSteps {
  static checkoutInto(job: WorkflowJob, checkoutPath: string): WorkflowStep {
    const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@") === true && step.with?.path === checkoutPath);
    assert.ok(checkout, `a checkout into ${checkoutPath}`);
    return checkout;
  }

  static mentioning(job: WorkflowJob, text: string): readonly WorkflowStep[] {
    return job.steps.filter((step) => JSON.stringify(step).includes(text));
  }
}

describe("GithubWorkflowGenerator.generate route job", () => {
  it("names the workflow and the steps that check out and install the Thin Factory", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const stepNames = workflow.jobs.route.steps.map((step) => step.name);
    assert.equal(workflow.name, "Thin Factory");
    assert.ok(stepNames.includes("Check out the Thin Factory at the pinned version (actions/checkout v4.4.0)"), stepNames.join(", "));
    assert.ok(stepNames.includes("Install the Thin Factory"), stepNames.join(", "));
  });

  it("checks out the Project's default branch and the Thin Factory at thin_factory_version, with the deploy key only in that checkout", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const route = workflow.jobs.route;
    const projectCheckout = WorkflowSteps.checkoutInto(route, "project");
    const factoryCheckout = WorkflowSteps.checkoutInto(route, "thin-factory-core");
    const factoryCheckoutInputs = factoryCheckout.with ?? {};
    assert.equal(projectCheckout.with?.ref, "${{ github.event.repository.default_branch || github.ref }}");
    assert.equal(factoryCheckoutInputs.repository, "mohasarc/thin-factory");
    assert.equal(factoryCheckoutInputs.ref, "v0.1.0");
    assert.equal(factoryCheckoutInputs["ssh-key"], "${{ secrets.THIN_FACTORY_CORE_DEPLOY_KEY }}");
    assert.deepEqual(WorkflowSteps.mentioning(route, "secrets."), [factoryCheckout]);
  });

  it("pins every action to a full commit SHA", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const actions = workflow.jobs.route.steps.flatMap((step) => (step.uses === undefined ? [] : [step.uses]));
    assert.ok(actions.length > 0, "the route job uses actions");
    for (const action of actions) assert.match(action, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  });

  it("holds no Provider or Harness secret", async () => {
    const workflow = await GeneratedWorkflowOf.config(`${PINNED_CONFIG}harness: { triage: { provider: codex } }\n`);

    const routeJobText = JSON.stringify(workflow.jobs.route);
    assert.doesNotMatch(routeJobText, /LINEAR_API_KEY|CLAUDE_CODE_OAUTH_TOKEN|CODEX_API_KEY/);
  });

  it("installs the Thin Factory's production dependencies and outputs the Steps thin-factory entry github selects", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const route = workflow.jobs.route;
    const [install] = WorkflowSteps.mentioning(route, "pnpm install");
    assert.equal(install?.run, "pnpm install --prod --frozen-lockfile");
    assert.equal(install["working-directory"], "thin-factory-core");
    const routeStep = route.steps.find((step) => step.id === "route");
    assert.equal(routeStep?.run, "node ../thin-factory-core/bin/thin-factory entry github");
    assert.equal(routeStep["working-directory"], "project");
    assert.equal(route.outputs?.steps, "${{ steps.route.outputs.steps }}");
  });
});

describe("GithubWorkflowGenerator.generate run job", () => {
  it("runs one job per Step the route job selects, and none when it selects nothing", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const run = workflow.jobs.run;
    assert.equal(run.needs, "route");
    assert.equal(run.if, "needs.route.outputs.steps != '[]'");
    assert.deepEqual(run.strategy, { "fail-fast": false, matrix: { step: "${{ fromJSON(needs.route.outputs.steps) }}" } });
  });

  it("lets one run per Step, and per PR for the Gate, go at a time, without cancelling the running one", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const pullRequestNumber = "(github.event.pull_request.number || github.event.issue.number || github.event.workflow_run.pull_requests[0].number)";
    assert.deepEqual(workflow.jobs.run.concurrency, {
      group: `thin-factory-\${{ matrix.step }}\${{ matrix.step == 'gate' && ${pullRequestNumber} && format('-{0}', ${pullRequestNumber}) || '' }}`,
      "cancel-in-progress": false,
    });
  });

  it("ends the job in whole minutes after the agent's timeout", async () => {
    const agentTimeoutMinutes = 45.5;
    const workflow = await GeneratedWorkflowOf.config(`${PINNED_CONFIG}agent_timeout_minutes: ${String(agentTimeoutMinutes)}\n`);

    const jobTimeoutMinutes = workflow.jobs.run["timeout-minutes"];
    assert.ok(Number.isInteger(jobTimeoutMinutes), `${String(jobTimeoutMinutes)} is whole minutes`);
    assert.ok(jobTimeoutMinutes > agentTimeoutMinutes, `${String(jobTimeoutMinutes)} is after the agent's timeout`);
  });

  it("routes the run's own event again and runs only its matrix Step, with the Linear key", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const run = workflow.jobs.run;
    WorkflowSteps.checkoutInto(run, "project");
    WorkflowSteps.checkoutInto(run, "thin-factory-core");
    const [runStep] = WorkflowSteps.mentioning(run, "entry github --run");
    assert.equal(runStep?.run, 'node ../thin-factory-core/bin/thin-factory entry github --run "$THIN_FACTORY_STEP"');
    assert.equal(runStep["working-directory"], "project");
    const runStepEnvironment = runStep.env ?? {};
    assert.equal(runStepEnvironment.THIN_FACTORY_STEP, "${{ matrix.step }}");
    assert.equal(runStepEnvironment.THIN_FACTORY_ISSUE, undefined);
    assert.equal(runStepEnvironment.LINEAR_API_KEY, "${{ secrets.LINEAR_API_KEY }}");
  });
});

describe("GithubWorkflowGenerator.generate run job Harnesses", () => {
  it("installs a pinned Claude Code and passes its token when no Step selects another Harness", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const run = workflow.jobs.run;
    const installs = WorkflowSteps.mentioning(run, "npm install --global").map((step) => step.run);
    const [runStep] = WorkflowSteps.mentioning(run, "entry github --run");
    const runStepEnvironment = runStep?.env ?? {};
    assert.equal(installs.length, 1);
    assert.match(installs[0] ?? "", /^npm install --global @anthropic-ai\/claude-code@\d+\.\d+\.\d+$/);
    assert.equal(runStepEnvironment.CLAUDE_CODE_OAUTH_TOKEN, "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}");
    assert.equal(runStepEnvironment.CODEX_API_KEY, undefined);
  });

  it("installs a pinned version and passes the token of every Harness a Step selects", async () => {
    const workflow = await GeneratedWorkflowOf.config(`${PINNED_CONFIG}harness: { triage: { provider: codex } }\n`);

    const run = workflow.jobs.run;
    const installs = WorkflowSteps.mentioning(run, "npm install --global").map((step) => step.run);
    const [runStep] = WorkflowSteps.mentioning(run, "entry github --run");
    const runStepEnvironment = runStep?.env ?? {};
    assert.equal(installs.length, 2);
    assert.match(installs[0] ?? "", /^npm install --global @anthropic-ai\/claude-code@\d+\.\d+\.\d+$/);
    assert.match(installs[1] ?? "", /^npm install --global @openai\/codex@\d+\.\d+\.\d+$/);
    assert.equal(runStepEnvironment.CLAUDE_CODE_OAUTH_TOKEN, "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}");
    assert.equal(runStepEnvironment.CODEX_API_KEY, "${{ secrets.CODEX_API_KEY }}");
  });

  it("passes secrets only to the Thin Factory checkout and the Step run", async () => {
    const workflow = await GeneratedWorkflowOf.config(`${PINNED_CONFIG}harness: { default: codex }\n`);

    const run = workflow.jobs.run;
    const stepsWithSecrets = WorkflowSteps.mentioning(run, "secrets.");
    assert.deepEqual(stepsWithSecrets, [WorkflowSteps.checkoutInto(run, "thin-factory-core"), ...WorkflowSteps.mentioning(run, "entry github --run")]);
  });
});

describe("GithubWorkflowGenerator.generate GitHub tokens", () => {
  it("gives the route Step the run's own token, allowed to read PRs, to look up a commented PR", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const routeStep = workflow.jobs.route.steps.find((step) => step.id === "route");
    assert.equal(routeStep?.env?.GH_TOKEN, "${{ github.token }}");
    assert.deepEqual(workflow.permissions, { contents: "read", "pull-requests": "read" });
  });

  it("gives the Gate run only the Reviewer's token, empty when that secret is unset, and every other Step run the Builder's token", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const [runStep] = WorkflowSteps.mentioning(workflow.jobs.run, "entry github --run");
    assert.equal(runStep?.env?.GH_TOKEN, "${{ matrix.step == 'gate' && secrets.THIN_FACTORY_REVIEWER_TOKEN || matrix.step != 'gate' && secrets.THIN_FACTORY_BUILDER_TOKEN || '' }}");
  });
});
