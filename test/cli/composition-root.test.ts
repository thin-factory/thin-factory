import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { CompositionRoot } from "../../src/cli/composition-root.ts";
import { ProjectConfigLoader, type ProjectConfig } from "../../src/config/project-config.ts";
import { BuildAgent } from "../../src/steps/build-agent.ts";
import { BuildStep } from "../../src/steps/build-step.ts";
import { GitRepositories } from "../support/git-repositories.ts";

const SECRETS = { LINEAR_API_KEY: "lin_api_test", FACTORY_GITHUB_TOKEN: "ghp_test" };
const ACTIONS_VARIABLES = { GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "mohasarc/kudospage", GITHUB_RUN_ID: "42" };

const VALID_CONFIG: ProjectConfig = {
  tracker: { provider: "linear", teamKey: "KUD" },
  codeHost: { provider: "github", repository: "mohasarc/kudospage" },
  harness: { provider: "claude-code" },
  checkCommands: ["pnpm test"],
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
  it("gives the BuildStep the project directory and the Actions run link", () => {
    const environment = new CompositionRoot({ ...SECRETS, ...ACTIONS_VARIABLES }, "/work/kudospage").stepEnvironment({ config: VALID_CONFIG });

    assert.equal(environment.projectDirectory, "/work/kudospage");
    assert.equal(environment.runLink, "https://github.com/mohasarc/kudospage/actions/runs/42");
    assert.ok(environment.now() instanceof Date);
  });

  it("leaves the run link out outside GitHub Actions", () => {
    const environment = new CompositionRoot(SECRETS, "/work/kudospage").stepEnvironment({ config: VALID_CONFIG });

    assert.equal(environment.runLink, undefined);
  });

  it("gives the BuildStep the Project Config's check commands", () => {
    const environment = new CompositionRoot(SECRETS, "/work/kudospage").stepEnvironment({ config: VALID_CONFIG });

    assert.deepEqual(environment.checkCommands, ["pnpm test"]);
  });

  it("gives the BuildStep the Project guidance when there is some", () => {
    const root = new CompositionRoot(SECRETS, "/work/kudospage");

    assert.equal(root.stepEnvironment({ config: VALID_CONFIG, guidance: "Keep pages small." }).guidance, "Keep pages small.");
    assert.equal(root.stepEnvironment({ config: VALID_CONFIG }).guidance, undefined);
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
