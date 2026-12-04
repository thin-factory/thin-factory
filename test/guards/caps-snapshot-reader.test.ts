import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CapsSnapshotReader } from "../../src/guards/caps-snapshot-reader.ts";
import type { TrackerStatusCounter } from "../../src/tracker/tracker-status-counter.ts";

const NOW = new Date("2026-12-02T09:30:00.000Z");

const UTC_MIDNIGHT = new Date("2026-12-02T00:00:00.000Z");

class StubStatusCounter implements TrackerStatusCounter {
  readonly movesSinceAsked: Date[] = [];

  private readonly issueCounts: ReadonlyMap<string, number>;

  private readonly moveCounts: ReadonlyMap<string, number>;

  constructor(counts: { readonly issuesIn?: Readonly<Record<string, number>>; readonly movesInto?: Readonly<Record<string, number>> }) {
    this.issueCounts = new Map(Object.entries(counts.issuesIn ?? {}));
    this.moveCounts = new Map(Object.entries(counts.movesInto ?? {}));
  }

  countIssuesIn(status: string): Promise<number> {
    return Promise.resolve(this.issueCounts.get(status) ?? 0);
  }

  countMovesIntoSince(status: string, since: Date): Promise<number> {
    this.movesSinceAsked.push(since);
    return Promise.resolve(this.moveCounts.get(status) ?? 0);
  }
}

describe("CapsSnapshotReader.read", () => {
  it("counts only Issues In Progress as Builds running, apart from those in Fixing or In Review", async () => {
    const statusCounter = new StubStatusCounter({ issuesIn: { "In Progress": 1, Fixing: 2, "In Review": 4, Todo: 8 } });

    const snapshot = await new CapsSnapshotReader(statusCounter, () => NOW).read();

    assert.equal(snapshot.buildingCount, 1);
    assert.equal(snapshot.inReviewCount, 4);
  });

  it("counts Issues in Fixing as fix Builds running", async () => {
    const statusCounter = new StubStatusCounter({ issuesIn: { "In Progress": 1, Fixing: 2, "Needs Fix": 4 } });

    const snapshot = await new CapsSnapshotReader(statusCounter, () => NOW).read();

    assert.equal(snapshot.fixingCount, 2);
  });

  it("counts moves into In Progress or Fixing since 00:00 UTC as Builds started today", async () => {
    const statusCounter = new StubStatusCounter({ movesInto: { "In Progress": 2, Fixing: 1, "In Review": 5 } });

    const snapshot = await new CapsSnapshotReader(statusCounter, () => NOW).read();

    assert.equal(snapshot.buildsStartedToday, 3);
    assert.deepEqual(statusCounter.movesSinceAsked, [UTC_MIDNIGHT, UTC_MIDNIGHT]);
  });

  it("counts moves into Fixing since 00:00 UTC as fix Builds started today", async () => {
    const statusCounter = new StubStatusCounter({ movesInto: { "In Progress": 2, Fixing: 1, "Needs Fix": 5 } });

    const snapshot = await new CapsSnapshotReader(statusCounter, () => NOW).read();

    assert.equal(snapshot.fixBuildsStartedToday, 1);
  });
});
