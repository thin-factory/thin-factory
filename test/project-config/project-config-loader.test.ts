import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ProjectConfigLoader } from "../../src/project-config/project-config-loader.ts";
import { RouteTable } from "../../src/routing/route-table.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

describe("ProjectConfigLoader.load", () => {
  it("returns the core defaults when the Project has no config file", async () => {
    const projectDirectory = await ConfiguredProject.withoutConfig();

    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    assert.deepEqual(config.caps, { maxBuilding: 1, maxInReview: 3, maxBuildsPerDay: 3, maxGateRounds: 3, maxFixing: 1, maxFixBuildsPerDay: 10 });
    assert.deepEqual(config.schedules, { triage: "0 6 * * *", build: "0 * * * *", fix: "30 * * * *" });
    assert.deepEqual(config.harness.default, { harness: "claude-code" });
    assert.deepEqual(config.harness.perStep, {});
    assert.equal(config.buildStrategy, "scheduled");
    assert.equal(config.statusLines, true);
    assert.equal(config.agentTimeoutMinutes, 60);
    assert.deepEqual(config.owners, []);
    assert.deepEqual(config.checkCommands, []);
    assert.deepEqual(config.ciWorkflows, []);
    assert.equal(config.thinFactoryVersion, undefined);
    assert.equal(config.tracker, undefined);
    assert.equal(config.codeHost, undefined);
    assert.equal(config.identities, undefined);
  });

  it("takes the keys a config file sets, a schedules map whole, and the core defaults for the keys it leaves out", async () => {
    const projectDirectory = await ConfiguredProject.withConfig(
      "caps: { max_building: 2 }\nstatus_lines: false\nowners: [mohasarc]\nharness: { triage: { provider: claude-code, model: claude-haiku } }\nschedules: { triage: '0 7 * * *' }\n",
    );

    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    assert.deepEqual(config.caps, { maxBuilding: 2, maxInReview: 3, maxBuildsPerDay: 3, maxGateRounds: 3, maxFixing: 1, maxFixBuildsPerDay: 10 });
    assert.equal(config.statusLines, false);
    assert.deepEqual(config.owners, ["mohasarc"]);
    assert.deepEqual(config.harness.perStep, { triage: { harness: "claude-code", model: "claude-haiku" } });
    assert.deepEqual(config.harness.default, { harness: "claude-code" });
    assert.deepEqual(config.schedules, { triage: "0 7 * * *" });
    assert.equal(config.agentTimeoutMinutes, 60);
  });

  it("selects codex for a Step and as the default Harness", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("harness: { default: codex, triage: { provider: codex, model: gpt-5-codex } }\n");

    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    assert.deepEqual(config.harness.perStep, { triage: { harness: "codex", model: "gpt-5-codex" } });
    assert.deepEqual(config.harness.default, { harness: "codex" });
  });

  it("reports a Harness that doesn't exist by its path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("harness: { triage: { provider: cursor } }\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.ok(!result.valid, "the config is invalid");
    assert.match(result.problems.join("\n"), /^harness\.triage\.provider: /m);
  });

  it("takes caps.max_fixing from the config, keeping the other caps' defaults", async () => {
    const config = await ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig("caps: { max_fixing: 2 }\n"));

    assert.deepEqual(config.caps, { maxBuilding: 1, maxInReview: 3, maxBuildsPerDay: 3, maxGateRounds: 3, maxFixing: 2, maxFixBuildsPerDay: 10 });
  });

  it("reports a negative caps.max_fixing by its path", async () => {
    const result = await ProjectConfigLoader.load(await ConfiguredProject.withConfig("caps: { max_fixing: -1 }\n"));

    assert.ok(!result.valid, "the config is invalid");
    assert.match(result.problems.join("\n"), /^caps\.max_fixing: /m);
  });

  it("takes a caps.max_fix_builds_per_day of 0, keeping the other caps' defaults", async () => {
    const config = await ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig("caps: { max_fix_builds_per_day: 0 }\n"));

    assert.deepEqual(config.caps, { maxBuilding: 1, maxInReview: 3, maxBuildsPerDay: 3, maxGateRounds: 3, maxFixing: 1, maxFixBuildsPerDay: 0 });
  });

  it("reports a negative caps.max_fix_builds_per_day by its path", async () => {
    const result = await ProjectConfigLoader.load(await ConfiguredProject.withConfig("caps: { max_fix_builds_per_day: -1 }\n"));

    assert.ok(!result.valid, "the config is invalid");
    assert.match(result.problems.join("\n"), /^caps\.max_fix_builds_per_day: /m);
  });

  it("takes a continuous build_strategy", async () => {
    const config = await ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig("build_strategy: continuous\n"));

    assert.equal(config.buildStrategy, "continuous");
  });

  it("reports a build_strategy that is neither scheduled nor continuous by its path", async () => {
    const result = await ProjectConfigLoader.load(await ConfiguredProject.withConfig("build_strategy: eager\n"));

    assert.ok(!result.valid, "the config is invalid");
    assert.match(result.problems.join("\n"), /^build_strategy: /m);
  });

  it("reports a key of the wrong type by its path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("caps: { max_building: one }\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(result, { valid: false, problems: ["caps.max_building: Invalid input: expected number, received string"] });
  });

  it("reports each unknown key by its full path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("caps: { max_parallel: 2 }\ncolour: red\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(result, { valid: false, problems: ["caps.max_parallel: unknown key", "colour: unknown key"] });
  });

  it("reports a file that is not YAML by the config path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("caps: [unclosed\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.ok(!result.valid, "the config is invalid");
    assert.equal(result.problems.length, 1);
    assert.match(result.problems[0] ?? "", /^\.thin-factory\/config\.yml: \S/);
  });

  it("reports a file that is not a mapping of keys by the config path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("- caps\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(result, { valid: false, problems: [".thin-factory/config.yml: Invalid input: expected object, received array"] });
  });

  it("returns the core defaults for an empty config file", async () => {
    const config = await ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig(""));

    assert.deepEqual(config.caps, { maxBuilding: 1, maxInReview: 3, maxBuildsPerDay: 3, maxGateRounds: 3, maxFixing: 1, maxFixBuildsPerDay: 10 });
  });

  it("returns the core defaults for a config file holding only comments", async () => {
    const config = await ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig("# caps: { max_building: 2 }\n"));

    assert.deepEqual(config.caps, { maxBuilding: 1, maxInReview: 3, maxBuildsPerDay: 3, maxGateRounds: 3, maxFixing: 1, maxFixBuildsPerDay: 10 });
  });

  it("routes by the default route table when the config has no routes", async () => {
    const config = await ConfiguredProject.validConfigOf(await ConfiguredProject.withoutConfig());

    assert.deepEqual(config.routeTable.routes, RouteTable.default().routes);
  });

  it("routes by the config's routes alone when it has them", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("routes:\n  - on: schedule\n    step: build\n    when: { schedule: nightly }\n");

    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    assert.deepEqual(config.routeTable.routes, [{ on: "schedule", step: "build", when: { schedule: "nightly" } }]);
  });

  it("reports a Route naming a Step that doesn't exist by its path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("routes:\n  - on: schedule\n    step: deploy\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.ok(!result.valid, "the config is invalid");
    assert.match(result.problems.join("\n"), /^routes\.0\.step: /m);
  });

  it("reports a schedule that repeats another schedule's cron by its path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig('schedules:\n  triage: "0 6 * * *"\n  nightly: "0  6 * * *"\n');

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(result, { valid: false, problems: ["schedules.nightly: same cron as schedules.triage"] });
  });

  it("reports a schedule that is not a five-field cron by its path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("schedules:\n  triage: banana\n  build: '0 * * *'\n  nightly: '*/15 0-6 * * 1,3'\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(result, {
      valid: false,
      problems: ["schedules.triage: expected a five-field cron expression", "schedules.build: expected a five-field cron expression"],
    });
  });
});

describe("ProjectConfigLoader.load with a GitHub tracker", () => {
  it("takes the Project as its organization and number, and the Issues repository from code_host.repository", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: github, project: acme/7 }\ncode_host: { provider: github, repository: acme/app }\n");

    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    assert.deepEqual(config.tracker, { provider: "github", project: { organization: "acme", number: 7 }, repository: "acme/app" });
  });

  it("takes the Issues repository the tracker names over code_host.repository", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: github, project: acme/7, repository: acme/issues }\ncode_host: { provider: github, repository: acme/app }\n");

    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    assert.deepEqual(config.tracker, { provider: "github", project: { organization: "acme", number: 7 }, repository: "acme/issues" });
  });

  it("takes a GitHub tracker without a Project or a repository, so a run can name them", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: github }\n");

    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    assert.deepEqual(config.tracker, { provider: "github", project: undefined, repository: undefined });
  });

  it("reports a Project that isn't an organization and a number by its path", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: github, project: acme }\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(result, { valid: false, problems: ["tracker.project: expected <organization>/<number>"] });
  });

  it("reports a team under a GitHub tracker as an unknown key", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: github, project: acme/7, team: KUD }\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(result, { valid: false, problems: ["tracker.team: unknown key"] });
  });

  it("reports a team under a Linear tracker as an unknown key", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: linear, project: 1a2b3c4d5e6f, team: KUD }\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.deepEqual(result, { valid: false, problems: ["tracker.team: unknown key"] });
  });

  it("reports a Linear tracker without a project by its key", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: linear }\n");

    const result = await ProjectConfigLoader.load(projectDirectory);

    assert.equal(result.valid, false);
    assert.deepEqual(result.problems.map((problem) => problem.split(":")[0]), ["tracker.project"]);
  });

  it("takes a Linear tracker with its project", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("tracker: { provider: linear, project: 1a2b3c4d5e6f }\n");

    const config = await ConfiguredProject.validConfigOf(projectDirectory);

    assert.deepEqual(config.tracker, { provider: "linear", project: "1a2b3c4d5e6f" });
  });
});
