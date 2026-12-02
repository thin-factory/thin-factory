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

interface GeneratedWorkflow {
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
