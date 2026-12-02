import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RouteTable } from "../../src/routing/route-table.ts";
import { Router } from "../../src/routing/router.ts";

describe("Router.select", () => {
  const router = new Router(RouteTable.default());

  it("selects Triage for the triage schedule", () => {
    assert.deepEqual(router.select({ kind: "schedule", schedule: "triage" }).steps, ["triage"]);
  });

  it("selects Build for the build schedule", () => {
    assert.deepEqual(router.select({ kind: "schedule", schedule: "build" }).steps, ["build"]);
  });

  it("selects no Step for a schedule no Route names", () => {
    assert.deepEqual(router.select({ kind: "schedule", schedule: "nightly" }).steps, []);
  });
});

describe("Router.select with overlapping Routes", () => {
  it("selects each Step once when several of its Routes match", () => {
    const overlappingTable = RouteTable.parse(
      "- on: schedule\n  step: triage\n  when: { schedule: triage }\n- on: schedule\n  step: triage\n  when: {}\n",
    );

    const decision = new Router(overlappingTable).select({ kind: "schedule", schedule: "triage" });

    assert.deepEqual(decision.steps, ["triage"]);
  });
});
