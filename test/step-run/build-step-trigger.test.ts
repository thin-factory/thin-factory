import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CapsSnapshotReader } from "../../src/guards/caps-snapshot-reader.ts";
import type { ProjectConfig } from "../../src/project-config/project-config.ts";
import { BuildStepTrigger } from "../../src/step-run/build-step-trigger.ts";
import type { TrackerStatusCounter } from "../../src/tracker/tracker-status-counter.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

const NOW = new Date("2026-12-02T09:30:00.000Z");

const CONTINUOUS = "build_strategy: continuous\n";

class StubStatusCounter implements TrackerStatusCounter {
  readonly readStatuses: string[] = [];

  private readonly issueCounts: ReadonlyMap<string, number>;

  private readonly moveCounts: ReadonlyMap<string, number>;

  constructor(counts: { readonly issuesIn?: Readonly<Record<string, number>>; readonly movesInto?: Readonly<Record<string, number>> }) {
    this.issueCounts = new Map(Object.entries(counts.issuesIn ?? {}));
    this.moveCounts = new Map(Object.entries(counts.movesInto ?? {}));
  }

  countIssuesIn(status: string): Promise<number> {
    this.readStatuses.push(status);
    return Promise.resolve(this.issueCounts.get(status) ?? 0);
  }

  countMovesIntoSince(status: string): Promise<number> {
    this.readStatuses.push(status);
    return Promise.resolve(this.moveCounts.get(status) ?? 0);
  }
}

const ONE_ISSUE_IN_TODO = { Todo: 1 };

class BuildTrigger {
  static of(statusCounter: TrackerStatusCounter): BuildStepTrigger {
    return new BuildStepTrigger({ capsSnapshotReader: new CapsSnapshotReader(statusCounter, () => NOW), statusCounter });
  }

  static async config(configText: string): Promise<ProjectConfig> {
    return ConfiguredProject.validConfigOf(await ConfiguredProject.withConfig(configText));
  }
}

describe("BuildStepTrigger.decide", () => {
  it("decides no Build is due under the scheduled build_strategy, without reading the tracker", async () => {
    const statusCounter = new StubStatusCounter({ issuesIn: ONE_ISSUE_IN_TODO });

    const decision = await BuildTrigger.of(statusCounter).decide(await BuildTrigger.config("build_strategy: scheduled\n"));

    assert.deepEqual(decision, { kind: "none-due" });
    assert.deepEqual(statusCounter.readStatuses, []);
    assert.deepEqual(BuildStepTrigger.startRequestsOf(decision), []);
  });

  it("decides no Build is due when no Issue is in Todo", async () => {
    const decision = await BuildTrigger.of(new StubStatusCounter({})).decide(await BuildTrigger.config(CONTINUOUS));

    assert.deepEqual(decision, { kind: "none-due" });
    assert.deepEqual(BuildStepTrigger.startRequestsOf(decision), []);
  });

  it("decides the Build waits, naming the cap, when no Build slot is free", async () => {
    const statusCounter = new StubStatusCounter({ issuesIn: { ...ONE_ISSUE_IN_TODO, "In Review": 3 } });

    const decision = await BuildTrigger.of(statusCounter).decide(await BuildTrigger.config(CONTINUOUS));

    assert.deepEqual(decision, { kind: "waiting", reason: "max_in_review reached (3/3)" });
    assert.deepEqual(BuildStepTrigger.startRequestsOf(decision), []);
  });

  it("decides the Build waits at a max_building of 0", async () => {
    const decision = await BuildTrigger.of(new StubStatusCounter({ issuesIn: ONE_ISSUE_IN_TODO })).decide(await BuildTrigger.config(`${CONTINUOUS}caps: { max_building: 0 }\n`));

    assert.deepEqual(decision, { kind: "waiting", reason: "max_building reached (0/0)" });
  });

  it("asks to start a build pick run marked as started by the continuous build_strategy when an Issue is in Todo and a Build slot is free", async () => {
    const decision = await BuildTrigger.of(new StubStatusCounter({ issuesIn: ONE_ISSUE_IN_TODO })).decide(await BuildTrigger.config(CONTINUOUS));

    assert.deepEqual(decision, { kind: "start" });
    assert.deepEqual(BuildStepTrigger.startRequestsOf(decision), [{ step: "build", buildStrategy: "continuous" }]);
  });
});
