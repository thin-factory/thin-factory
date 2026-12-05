import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { KitPrompt, type KitPromptSources } from "../../src/agent-run/kit-prompt.ts";

class KitFixture {
  static async directoryWith(relativeFilePaths: readonly string[]): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), "thin-factory-kit-prompt-"));
    for (const relativeFilePath of relativeFilePaths) {
      const filePath = path.join(directory, relativeFilePath);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, `# ${relativeFilePath}\n`);
    }
    return directory;
  }

  static async triageSources(): Promise<KitPromptSources> {
    return {
      thinFactoryDirectory: await KitFixture.directoryWith(["kits/shared/step-agent.md", "kits/triage/triage.md", "providers/tracker/linear/usage.md", "providers/code-host/github/usage.md"]),
      projectDirectory: await KitFixture.directoryWith([]),
      trackerProvider: "linear",
      codeHostProvider: "github",
    };
  }

  static listedFiles(prompt: string): string[] {
    return [...prompt.matchAll(/^\d+\. (.+)$/gm)].map((match) => match[1] ?? "");
  }
}

const SCHEDULE_FACTS = { event: { kind: "schedule", schedule: "triage" }, statusLines: true } as const;

describe("KitPrompt.compose run facts", () => {
  it("states each field of the Thin Factory Event", async () => {
    const prompt = await KitPrompt.compose("triage", await KitFixture.triageSources(), {
      event: { kind: "schedule", schedule: "triage" },
      statusLines: true,
    });

    assert.match(prompt, /^Thin Factory Event:\n- kind: schedule\n- schedule: triage$/m);
  });

  it("states each fact of the PR a PR event is about", async () => {
    const prompt = await KitPrompt.compose("triage", await KitFixture.triageSources(), {
      event: { kind: "pr.opened", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" }, actor: "mohasarc" },
      statusLines: true,
    });

    assert.match(prompt, /^Thin Factory Event:\n- kind: pr\.opened\n- pullRequest\.number: 57\n- pullRequest\.branch: thin-factory\/KUD-42\n- pullRequest\.author: thin-factory-builder\n- actor: mohasarc$/m);
  });

  it("names the Build call, and the claimed Issue for the build call", async () => {
    const buildSources = { ...(await KitFixture.triageSources()), thinFactoryDirectory: await KitFixture.directoryWith(["kits/shared/step-agent.md", "kits/build/pick.md", "providers/tracker/linear/usage.md", "providers/code-host/github/usage.md"]) };
    const facts = { event: { kind: "schedule", schedule: "build" }, statusLines: true } as const;

    const pickPrompt = await KitPrompt.compose("build", buildSources, { ...facts, buildCall: { section: "pick", pickStatus: "Todo" } });
    const buildPrompt = await KitPrompt.compose("build", buildSources, { ...facts, buildCall: { section: "build", issue: "KUD-5" } });
    const triagePrompt = await KitPrompt.compose("triage", await KitFixture.triageSources(), facts);

    assert.match(pickPrompt, /^Build call: pick\n- picks from: Todo$/m);
    assert.match(buildPrompt, /^Build call: build\n- claimed Issue: KUD-5$/m);
    assert.doesNotMatch(triagePrompt, /Build call/);
  });

  it("names the status the fix Step's pick call picks from", async () => {
    const buildSources = { ...(await KitFixture.triageSources()), thinFactoryDirectory: await KitFixture.directoryWith(["kits/shared/step-agent.md", "kits/build/pick.md", "providers/tracker/linear/usage.md", "providers/code-host/github/usage.md"]) };
    const facts = { event: { kind: "dispatch", step: "fix" }, statusLines: true } as const;

    const pickPrompt = await KitPrompt.compose("fix", buildSources, { ...facts, buildCall: { section: "pick", pickStatus: "Needs Fix" } });

    assert.match(pickPrompt, /^Build call: pick\n- picks from: Needs Fix$/m);
  });

  it("states the Gate round with its mode when the Thin Factory counted one", async () => {
    const gateSources = { ...(await KitFixture.triageSources()), thinFactoryDirectory: await KitFixture.directoryWith(["kits/shared/step-agent.md", "kits/gate/gate.md", "providers/tracker/linear/usage.md", "providers/code-host/github/usage.md"]) };
    const facts = { event: { kind: "dispatch", step: "gate" }, statusLines: true } as const;

    const roundPrompt = await KitPrompt.compose("gate", gateSources, { ...facts, gateRound: { round: 3, maxGateRounds: 3, mode: "final" }, checkedHead: "6dcbd2575d7d97bf08b14409965af613a8f808f8" });
    const sweepPrompt = await KitPrompt.compose("gate", gateSources, facts);

    assert.match(roundPrompt, /^Gate round: 3 of 3 \(final\)$/m);
    assert.match(roundPrompt, /^Checked head: 6dcbd2575d7d97bf08b14409965af613a8f808f8$/m);
    assert.doesNotMatch(sweepPrompt, /Gate round|Checked head/);
  });

  it("says Status Lines are on when the Project keeps them", async () => {
    const prompt = await KitPrompt.compose("triage", await KitFixture.triageSources(), {
      event: { kind: "schedule", schedule: "triage" },
      statusLines: true,
    });

    assert.match(prompt, /^Status Lines: on$/m);
  });

  it("says Status Lines are off when the Project switched them off", async () => {
    const prompt = await KitPrompt.compose("triage", await KitFixture.triageSources(), {
      event: { kind: "schedule", schedule: "triage" },
      statusLines: false,
    });

    assert.match(prompt, /^Status Lines: off$/m);
  });
});

describe("KitPrompt.compose Kit files", () => {
  it("lists the Kit, Tracker and Code Host Provider, and Project files by absolute path in customisation order", async () => {
    const thinFactoryDirectory = await KitFixture.directoryWith([
      "kits/shared/step-agent.md",
      "kits/shared/reports.md",
      "kits/shared/notes.txt",
      "kits/triage/triage.md",
      "kits/build/build.md",
      "providers/tracker/linear/usage.md",
      "providers/tracker/linear/mapping.md",
      "providers/code-host/github/usage.md",
      "providers/code-host/github/mapping.md",
    ]);
    const projectDirectory = await KitFixture.directoryWith([
      "AGENTS.md",
      ".thin-factory/project.md",
      ".thin-factory/steps/triage.md",
      ".thin-factory/steps/build.md",
    ]);

    const prompt = await KitPrompt.compose("triage", { thinFactoryDirectory, projectDirectory, trackerProvider: "linear", codeHostProvider: "github" }, SCHEDULE_FACTS);

    assert.deepEqual(KitFixture.listedFiles(prompt), [
      path.join(thinFactoryDirectory, "kits/shared/reports.md"),
      path.join(thinFactoryDirectory, "kits/shared/step-agent.md"),
      path.join(thinFactoryDirectory, "kits/triage/triage.md"),
      path.join(thinFactoryDirectory, "providers/tracker/linear/mapping.md"),
      path.join(thinFactoryDirectory, "providers/tracker/linear/usage.md"),
      path.join(thinFactoryDirectory, "providers/code-host/github/mapping.md"),
      path.join(thinFactoryDirectory, "providers/code-host/github/usage.md"),
      path.join(projectDirectory, "AGENTS.md"),
      path.join(projectDirectory, ".thin-factory/project.md"),
      path.join(projectDirectory, ".thin-factory/steps/triage.md"),
    ]);
  });
});

describe("KitPrompt.compose Tracker setup docs", () => {
  it("lists the Tracker's mapping but none of its setup docs, which only Install and Doctor read", async () => {
    const thinFactoryDirectory = await KitFixture.directoryWith([
      "kits/shared/step-agent.md",
      "kits/triage/triage.md",
      "providers/tracker/linear/mapping.md",
      "providers/tracker/linear/setup/install.md",
      "providers/tracker/linear/setup/doctor.md",
      "providers/code-host/github/usage.md",
    ]);
    const projectDirectory = await KitFixture.directoryWith([]);

    const prompt = await KitPrompt.compose("triage", { thinFactoryDirectory, projectDirectory, trackerProvider: "linear", codeHostProvider: "github" }, SCHEDULE_FACTS);

    assert.deepEqual(KitFixture.listedFiles(prompt), [
      path.join(thinFactoryDirectory, "kits/shared/step-agent.md"),
      path.join(thinFactoryDirectory, "kits/triage/triage.md"),
      path.join(thinFactoryDirectory, "providers/tracker/linear/mapping.md"),
      path.join(thinFactoryDirectory, "providers/code-host/github/usage.md"),
    ]);
  });
});

describe("KitPrompt.compose fix Step", () => {
  it("gives the fix Step agent the Build Kit and the Project's Build Overlay", async () => {
    const thinFactoryDirectory = await KitFixture.directoryWith(["kits/shared/step-agent.md", "kits/build/build.md", "kits/build/pick.md", "providers/tracker/linear/usage.md", "providers/code-host/github/usage.md"]);
    const projectDirectory = await KitFixture.directoryWith([".thin-factory/steps/build.md", ".thin-factory/steps/fix.md"]);
    const facts = { event: { kind: "dispatch", step: "fix" }, statusLines: true } as const;

    const prompt = await KitPrompt.compose("fix", { thinFactoryDirectory, projectDirectory, trackerProvider: "linear", codeHostProvider: "github" }, facts);

    assert.match(prompt, /^You are the Thin Factory's fix Step agent\./);
    assert.deepEqual(KitFixture.listedFiles(prompt), [
      path.join(thinFactoryDirectory, "kits/shared/step-agent.md"),
      path.join(thinFactoryDirectory, "kits/build/build.md"),
      path.join(thinFactoryDirectory, "kits/build/pick.md"),
      path.join(thinFactoryDirectory, "providers/tracker/linear/usage.md"),
      path.join(thinFactoryDirectory, "providers/code-host/github/usage.md"),
      path.join(projectDirectory, ".thin-factory/steps/build.md"),
    ]);
  });
});

describe("KitPrompt.compose missing Project files", () => {
  it("leaves out the Project files that don't exist", async () => {
    const sources = await KitFixture.triageSources();
    await writeFile(path.join(sources.projectDirectory, "AGENTS.md"), "# AGENTS.md\n");

    const prompt = await KitPrompt.compose("triage", sources, SCHEDULE_FACTS);

    assert.deepEqual(KitFixture.listedFiles(prompt), [
      path.join(sources.thinFactoryDirectory, "kits/shared/step-agent.md"),
      path.join(sources.thinFactoryDirectory, "kits/triage/triage.md"),
      path.join(sources.thinFactoryDirectory, "providers/tracker/linear/usage.md"),
      path.join(sources.thinFactoryDirectory, "providers/code-host/github/usage.md"),
      path.join(sources.projectDirectory, "AGENTS.md"),
    ]);
  });
});

describe("KitPrompt.compose Thin Factory directory", () => {
  it("says Kit paths such as kits/… and providers/… are relative to the Thin Factory directory", async () => {
    const sources = await KitFixture.triageSources();

    const prompt = await KitPrompt.compose("triage", sources, SCHEDULE_FACTS);

    assert.ok(prompt.includes(`relative to the Thin Factory directory: ${sources.thinFactoryDirectory}\n`), prompt);
  });
});
