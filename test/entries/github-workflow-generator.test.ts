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
  readonly id?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, string | number | boolean>>;
  readonly "working-directory"?: string;
}

interface WorkflowJob {
  readonly outputs?: Readonly<Record<string, string>>;
  readonly steps: readonly WorkflowStep[];
}

interface GeneratedWorkflow {
  readonly jobs: { readonly route: WorkflowJob };
  readonly on: {
    readonly schedule: readonly { readonly cron: string }[];
    readonly workflow_dispatch: { readonly inputs: { readonly step: WorkflowDispatchInput; readonly issue: WorkflowDispatchInput } };
  };
}

class GeneratedWorkflowOf {
  static async config(configText: string): Promise<GeneratedWorkflow> {
    const projectDirectory = await ConfiguredProject.withConfig(configText);
    const config = await ConfiguredProject.validConfigOf(projectDirectory);
    const factoryVersion = config.factoryVersion ?? "";
    return parseYaml(GithubWorkflowGenerator.generate({ ...config, factoryVersion })) as GeneratedWorkflow;
  }
}

const PINNED_CONFIG = "factory_version: v0.1.0\n";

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
  it("checks out the Project's default branch and the Factory at factory_version, with the deploy key only in that checkout", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const route = workflow.jobs.route;
    const projectCheckout = WorkflowSteps.checkoutInto(route, "project");
    const factoryCheckout = WorkflowSteps.checkoutInto(route, "factory-core");
    const factoryCheckoutInputs = factoryCheckout.with ?? {};
    assert.equal(projectCheckout.with?.ref, "${{ github.event.repository.default_branch || github.ref }}");
    assert.equal(factoryCheckoutInputs.repository, "mohasarc/factory");
    assert.equal(factoryCheckoutInputs.ref, "v0.1.0");
    assert.equal(factoryCheckoutInputs["ssh-key"], "${{ secrets.FACTORY_CORE_DEPLOY_KEY }}");
    assert.deepEqual(WorkflowSteps.mentioning(route, "secrets."), [factoryCheckout]);
  });

  it("pins every action to a full commit SHA", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const actions = workflow.jobs.route.steps.flatMap((step) => (step.uses === undefined ? [] : [step.uses]));
    assert.ok(actions.length > 0, "the route job uses actions");
    for (const action of actions) assert.match(action, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  });

  it("holds no Provider secret", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const routeJobText = JSON.stringify(workflow.jobs.route);
    assert.doesNotMatch(routeJobText, /LINEAR_API_KEY|_TOKEN/);
  });

  it("installs the Factory's production dependencies and outputs the Steps factory entry github selects", async () => {
    const workflow = await GeneratedWorkflowOf.config(PINNED_CONFIG);

    const route = workflow.jobs.route;
    const [install] = WorkflowSteps.mentioning(route, "pnpm install");
    assert.equal(install?.run, "pnpm install --prod --frozen-lockfile");
    assert.equal(install["working-directory"], "factory-core");
    const routeStep = route.steps.find((step) => step.id === "route");
    assert.equal(routeStep?.run, "node ../factory-core/bin/factory entry github");
    assert.equal(routeStep["working-directory"], "project");
    assert.equal(route.outputs?.steps, "${{ steps.route.outputs.steps }}");
  });
});
