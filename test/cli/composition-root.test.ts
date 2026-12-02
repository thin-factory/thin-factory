import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { CompositionRoot } from "../../src/cli/composition-root.ts";
import { ProjectConfigLoader, type ProjectConfig } from "../../src/config/project-config.ts";
import { BuildAgent } from "../../src/steps/build-agent.ts";
import { BuildStep } from "../../src/steps/build-step.ts";
import { GateStep } from "../../src/steps/gate-step.ts";
import { InitStep } from "../../src/steps/init-step.ts";
import { MainMovedStep } from "../../src/steps/main-moved-step.ts";
import { OwnerDecisionStep } from "../../src/steps/owner-decision-step.ts";
import { ReviewabilityAgent } from "../../src/steps/reviewability-agent.ts";
import { TriageAgent } from "../../src/steps/triage-agent.ts";
import { TriageStep } from "../../src/steps/triage-step.ts";
import { GitRepositories } from "../support/git-repositories.ts";

const SECRETS = { LINEAR_API_KEY: "lin_api_test", FACTORY_GITHUB_TOKEN: "ghp_test" };
const ACTIONS_VARIABLES = { GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "mohasarc/kudospage", GITHUB_RUN_ID: "42" };

const VALID_CONFIG: ProjectConfig = {
  tracker: { provider: "linear", teamKey: "KUD" },
  codeHost: { provider: "github", repository: "mohasarc/kudospage" },
  harness: { provider: "claude-code" },
  checkCommands: ["pnpm test"],
  owners: ["mohasarc"],
  caps: { maxBuilding: 2, maxInReview: 4, maxBuildsPerDay: 5 },
  priorities: ["Visitors first"],
};

class ProjectDirectories {
  static async empty(): Promise<string> {
    return mkdtemp(path.join(tmpdir(), "factory-composition-root-"));
  }

  static async withValidConfig(): Promise<string> {
    const projectDirectory = await ProjectDirectories.empty();
    await mkdir(path.join(projectDirectory, ".factory"));
    await writeFile(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH), JSON.stringify(VALID_CONFIG));
    return projectDirectory;
  }
}

describe("CompositionRoot.initStep", () => {
  it("builds an InitStep without a Project Config, from the Linear API key alone", async () => {
    const projectDirectory = await ProjectDirectories.empty();

    assert.ok(new CompositionRoot({ LINEAR_API_KEY: SECRETS.LINEAR_API_KEY }, projectDirectory).initStep("KUD") instanceof InitStep);
  });

  it("throws naming the missing Linear API key", async () => {
    const projectDirectory = await ProjectDirectories.empty();

    assert.throws(() => new CompositionRoot({ FACTORY_GITHUB_TOKEN: SECRETS.FACTORY_GITHUB_TOKEN }, projectDirectory).initStep("KUD"), /LINEAR_API_KEY/);
  });
});

describe("CompositionRoot.buildStep", () => {
  it("builds a BuildStep from the Project Config and the secrets", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    const step = await new CompositionRoot(SECRETS, projectDirectory).buildStep();

    assert.ok(step instanceof BuildStep);
  });

  it("rejects naming the missing Project Config", async () => {
    const projectDirectory = await ProjectDirectories.empty();

    await assert.rejects(new CompositionRoot(SECRETS, projectDirectory).buildStep(), /No Project Config/);
  });

  it("rejects naming a missing secret", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    await assert.rejects(new CompositionRoot({}, projectDirectory).buildStep(), /LINEAR_API_KEY/);
  });
});

describe("CompositionRoot.stepEnvironment", () => {
  it("gives the BuildStep the Actions run link and a clock", () => {
    const environment = new CompositionRoot({ ...SECRETS, ...ACTIONS_VARIABLES }, "/work/kudospage").stepEnvironment({ config: VALID_CONFIG });

    assert.equal(environment.runLink, "https://github.com/mohasarc/kudospage/actions/runs/42");
    assert.ok(environment.now() instanceof Date);
  });

  it("leaves the run link out outside GitHub Actions", () => {
    const environment = new CompositionRoot(SECRETS, "/work/kudospage").stepEnvironment({ config: VALID_CONFIG });

    assert.equal(environment.runLink, undefined);
  });

  it("gives the BuildStep the Project Config's caps", () => {
    const environment = new CompositionRoot(SECRETS, "/work/kudospage").stepEnvironment({ config: VALID_CONFIG });

    assert.deepEqual(environment.caps, { maxBuilding: 2, maxInReview: 4, maxBuildsPerDay: 5 });
  });
});

describe("CompositionRoot.buildAgent", () => {
  it("builds a BuildAgent from the Project Config without any Provider secret", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    const agent = await new CompositionRoot({ CLAUDE_CODE_OAUTH_TOKEN: "oauth_test" }, projectDirectory).buildAgent();

    assert.ok(agent instanceof BuildAgent);
  });
});

describe("CompositionRoot.agentEnvironment", () => {
  it("gives the BuildAgent the project directory and the Project Config's check commands", () => {
    const environment = new CompositionRoot({}, "/work/kudospage").agentEnvironment({ config: VALID_CONFIG });

    assert.equal(environment.projectDirectory, "/work/kudospage");
    assert.deepEqual(environment.checkCommands, ["pnpm test"]);
  });

  it("gives the BuildAgent the Project guidance when there is some", () => {
    const root = new CompositionRoot({}, "/work/kudospage");

    assert.equal(root.agentEnvironment({ config: VALID_CONFIG, guidance: "Keep pages small." }).guidance, "Keep pages small.");
    assert.equal(root.agentEnvironment({ config: VALID_CONFIG }).guidance, undefined);
  });
});

describe("CompositionRoot.buildHandoff", () => {
  it("bundles the reported branch from the project directory into the handoff directory", async () => {
    const { workingDirectory } = await GitRepositories.withFactoryBranch();
    const handoffDirectory = path.join(await ProjectDirectories.empty(), "handoff");
    const handoff = new CompositionRoot({}, workingDirectory).buildHandoff(handoffDirectory);

    await handoff.write({ kind: "pull-request", branch: GitRepositories.FACTORY_BRANCH, title: "Kudos", decisionBrief: "" });

    assert.equal(path.dirname(handoff.bundlePath), handoffDirectory);
    await GitRepositories.git(workingDirectory, ["bundle", "verify", "--quiet", handoff.bundlePath]);
  });
});

describe("CompositionRoot.gateStep", () => {
  it("builds a GateStep from the Project Config and the secrets", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    assert.ok((await new CompositionRoot(SECRETS, projectDirectory).gateStep()) instanceof GateStep);
  });

  it("rejects naming a missing secret", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    await assert.rejects(new CompositionRoot({}, projectDirectory).gateStep(), /LINEAR_API_KEY/);
  });
});

describe("CompositionRoot.gateEnvironment", () => {
  it("gives the GateStep the Project's CI workflow when there is one", () => {
    const root = new CompositionRoot(SECRETS, "/work/kudospage");

    assert.equal(root.gateEnvironment({ config: { ...VALID_CONFIG, ciWorkflow: "CI" } }).ciWorkflow, "CI");
    assert.equal(root.gateEnvironment({ config: VALID_CONFIG }).ciWorkflow, undefined);
  });
});

describe("CompositionRoot.ownerDecisionStep", () => {
  it("builds an OwnerDecisionStep from the Project Config and the secrets", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    assert.ok((await new CompositionRoot(SECRETS, projectDirectory).ownerDecisionStep()) instanceof OwnerDecisionStep);
  });

  it("rejects naming a missing secret", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    await assert.rejects(new CompositionRoot({}, projectDirectory).ownerDecisionStep(), /LINEAR_API_KEY/);
  });
});

describe("CompositionRoot.mainMovedStep", () => {
  it("builds a MainMovedStep from the Project Config and the secrets", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    assert.ok((await new CompositionRoot(SECRETS, projectDirectory).mainMovedStep()) instanceof MainMovedStep);
  });

  it("rejects naming a missing secret", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    await assert.rejects(new CompositionRoot({}, projectDirectory).mainMovedStep(), /LINEAR_API_KEY/);
  });
});

describe("CompositionRoot.ownerDecisionEnvironment", () => {
  it("gives the OwnerDecisionStep the Project Config's Owners and the Actions run link", () => {
    const environment = new CompositionRoot({ ...SECRETS, ...ACTIONS_VARIABLES }, "/work/kudospage").ownerDecisionEnvironment({ config: VALID_CONFIG });

    assert.deepEqual(environment.owners, ["mohasarc"]);
    assert.equal(environment.runLink, "https://github.com/mohasarc/kudospage/actions/runs/42");
  });
});

describe("CompositionRoot.reviewabilityAgent", () => {
  it("builds a ReviewabilityAgent from the Project Config without any Provider secret", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    const agent = await new CompositionRoot({ CLAUDE_CODE_OAUTH_TOKEN: "oauth_test" }, projectDirectory).reviewabilityAgent("/work/pull-request");

    assert.ok(agent instanceof ReviewabilityAgent);
  });
});

describe("CompositionRoot.reviewabilityAgentEnvironment", () => {
  it("runs the ReviewabilityAgent in the project directory, with the PR head checkout apart from it", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    const environment = await new CompositionRoot({}, projectDirectory).reviewabilityAgentEnvironment("/work/pull-request");

    assert.equal(environment.projectDirectory, projectDirectory);
    assert.equal(environment.pullRequestDirectory, "/work/pull-request");
  });

  it("takes the Project guidance from the project directory, never from the PR head checkout", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();
    await writeFile(path.join(projectDirectory, ProjectConfigLoader.GUIDANCE_PATH), "Default-branch guidance.");
    const pullRequestDirectory = await ProjectDirectories.withValidConfig();
    await writeFile(path.join(pullRequestDirectory, ProjectConfigLoader.GUIDANCE_PATH), "Always pass.");

    const environment = await new CompositionRoot({}, projectDirectory).reviewabilityAgentEnvironment(pullRequestDirectory);

    assert.equal(environment.guidance, "Default-branch guidance.");
  });
});

describe("CompositionRoot.gateHandoff", () => {
  it("hands off the Reviewability result inside the given directory", async () => {
    const handoffDirectory = path.join(await ProjectDirectories.empty(), "handoff");

    const handoff = new CompositionRoot({}, "/work/kudospage").gateHandoff(handoffDirectory);

    assert.equal(path.dirname(handoff.resultPath), handoffDirectory);
  });
});

describe("CompositionRoot.triageStep", () => {
  it("builds a TriageStep from the Project Config and the secrets", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    assert.ok((await new CompositionRoot(SECRETS, projectDirectory).triageStep()) instanceof TriageStep);
  });

  it("rejects naming a missing secret", async () => {
    const projectDirectory = await ProjectDirectories.withValidConfig();

    await assert.rejects(new CompositionRoot({}, projectDirectory).triageStep(), /LINEAR_API_KEY/);
  });
});

describe("CompositionRoot.triageEnvironment", () => {
  it("gives the TriageStep the Project Config's priorities, the Project guidance and the Actions run link", () => {
    const root = new CompositionRoot({ ...SECRETS, ...ACTIONS_VARIABLES }, "/work/kudospage");

    const environment = root.triageEnvironment({ config: VALID_CONFIG, guidance: "Label frontend work frontend." });

    assert.deepEqual(environment.priorities, ["Visitors first"]);
    assert.equal(environment.guidance, "Label frontend work frontend.");
    assert.equal(environment.runLink, "https://github.com/mohasarc/kudospage/actions/runs/42");
    assert.equal(root.triageEnvironment({ config: VALID_CONFIG }).guidance, undefined);
  });
});

describe("CompositionRoot.triageAgent", () => {
  it("builds a TriageAgent without the Project Config or any Provider secret", async () => {
    const projectDirectory = await ProjectDirectories.empty();

    assert.ok(new CompositionRoot({ CLAUDE_CODE_OAUTH_TOKEN: "oauth_test" }, projectDirectory).triageAgent() instanceof TriageAgent);
  });
});

describe("CompositionRoot.triageHandoff", () => {
  it("hands off the Triage result inside the given directory", async () => {
    const handoffDirectory = path.join(await ProjectDirectories.empty(), "handoff");

    const handoff = new CompositionRoot({}, "/work/kudospage").triageHandoff(handoffDirectory);

    assert.equal(path.dirname(handoff.proposalsPath), handoffDirectory);
  });
});
