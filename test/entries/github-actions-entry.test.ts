import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { GithubActionsEntry, type GithubNativeEvent } from "../../src/entries/github-actions-entry.ts";
import { ConfiguredProject } from "../support/configured-project.ts";

class GithubEventFixture {
  static async read(name: string, fileName: string): Promise<GithubNativeEvent> {
    const payloadText = await readFile(new URL(`../fixtures/github-events/${fileName}`, import.meta.url), "utf8");
    return { name, payload: JSON.parse(payloadText) };
  }
}

class DefaultEntry {
  static async create(): Promise<GithubActionsEntry> {
    return new GithubActionsEntry(await ConfiguredProject.validConfigOf(await ConfiguredProject.withoutConfig()));
  }
}

describe("GithubActionsEntry.toFactoryEvent for schedule", () => {
  it("names the schedule whose cron fired", async () => {
    const entry = await DefaultEntry.create();

    const event = entry.toFactoryEvent(await GithubEventFixture.read("schedule", "schedule.json"));

    assert.deepEqual(event, { kind: "schedule", schedule: "triage" });
  });

  it("names a schedule the Project config adds", async () => {
    const projectDirectory = await ConfiguredProject.withConfig("schedules: { nightly: '30 2 * * *' }\n");
    const entry = new GithubActionsEntry(await ConfiguredProject.validConfigOf(projectDirectory));

    const event = entry.toFactoryEvent({ name: "schedule", payload: { schedule: "30 2 * * *" } });

    assert.deepEqual(event, { kind: "schedule", schedule: "nightly" });
  });

  it("converts no event for a cron no schedule names", async () => {
    const entry = await DefaultEntry.create();

    const event = entry.toFactoryEvent({ name: "schedule", payload: { schedule: "5 4 * * *" } });

    assert.equal(event, undefined);
  });

  it("converts no event for a schedule payload without its cron", async () => {
    const entry = await DefaultEntry.create();

    const event = entry.toFactoryEvent({ name: "schedule", payload: {} });

    assert.equal(event, undefined);
  });

  it("converts no event for a native event it doesn't support", async () => {
    const entry = await DefaultEntry.create();

    const event = entry.toFactoryEvent({ name: "release", payload: { action: "published" } });

    assert.equal(event, undefined);
  });
});

describe("GithubActionsEntry.toFactoryEvent for workflow_dispatch", () => {
  it("dispatches the Step and Issue the Owner asked for", async () => {
    const entry = await DefaultEntry.create();

    const event = entry.toFactoryEvent(await GithubEventFixture.read("workflow_dispatch", "workflow-dispatch.json"));

    assert.deepEqual(event, { kind: "dispatch", step: "build", issue: "KUD-7" });
  });

  it("dispatches the Step without an Issue when the issue input is empty", async () => {
    const entry = await DefaultEntry.create();

    const event = entry.toFactoryEvent({ name: "workflow_dispatch", payload: { inputs: { step: "triage", issue: "" } } });

    assert.deepEqual(event, { kind: "dispatch", step: "triage" });
  });

  it("converts no event for a Step that doesn't exist", async () => {
    const entry = await DefaultEntry.create();

    const event = entry.toFactoryEvent({ name: "workflow_dispatch", payload: { inputs: { step: "deploy" } } });

    assert.equal(event, undefined);
  });
});
