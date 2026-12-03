import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LocalEntry, type LocalEventOptions } from "../../src/entries/local-entry.ts";
import { THIN_FACTORY_EVENT_KINDS, type ThinFactoryEvent, type ThinFactoryEventKind } from "../../src/routing/thin-factory-event.ts";

const EVERY_OPTION: LocalEventOptions = {
  schedule: "triage",
  step: "gate",
  branch: "thin-factory/KUD-42",
  author: "thin-factory-builder",
  actor: "mohasarc",
  state: "approved",
  conclusion: "success",
  pr: 57,
};

const EVENT_BUILT_FROM_EVERY_OPTION: Readonly<Record<ThinFactoryEventKind, ThinFactoryEvent>> = {
  schedule: { kind: "schedule", schedule: "triage" },
  dispatch: { kind: "dispatch", step: "gate" },
  "pr.opened": { kind: "pr.opened", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" }, actor: "mohasarc" },
  "pr.review": { kind: "pr.review", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc", state: "approved" },
  "pr.comment": { kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" },
  "pr.closed": { kind: "pr.closed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" },
  "pr.merged": { kind: "pr.merged", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" } },
  "checks.completed": { kind: "checks.completed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, conclusion: "success" },
  "main.moved": { kind: "main.moved" },
};

const OPTIONS_NAMED_FOR: Readonly<Record<ThinFactoryEventKind, readonly string[]>> = {
  schedule: ["--schedule"],
  dispatch: ["--step"],
  "pr.opened": ["--pr", "--branch", "--author", "--actor"],
  "pr.review": ["--pr", "--branch", "--actor", "--state"],
  "pr.comment": ["--pr", "--branch", "--actor"],
  "pr.closed": ["--pr", "--branch", "--actor"],
  "pr.merged": ["--pr", "--branch", "--author"],
  "checks.completed": ["--pr", "--branch", "--conclusion"],
  "main.moved": [],
};

describe("LocalEntry.eventOf", () => {
  for (const kind of THIN_FACTORY_EVENT_KINDS) {
    it(`builds a ${kind} event from the options its fields need, ignoring the rest`, () => {
      assert.deepEqual(LocalEntry.eventOf(kind, EVERY_OPTION), { built: true, event: EVENT_BUILT_FROM_EVERY_OPTION[kind] });
    });
  }

  for (const kind of THIN_FACTORY_EVENT_KINDS) {
    const missingOptions = OPTIONS_NAMED_FOR[kind];
    if (missingOptions.length === 0) continue;

    it(`names every option a ${kind} event is missing`, () => {
      assert.deepEqual(LocalEntry.eventOf(kind, {}), { built: false, missingOptions });
    });
  }

  it("builds a main.moved event without any option", () => {
    assert.deepEqual(LocalEntry.eventOf("main.moved", {}), { built: true, event: { kind: "main.moved" } });
  });
});
