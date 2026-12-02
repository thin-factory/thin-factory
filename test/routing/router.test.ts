import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RouteTable } from "../../src/routing/route-table.ts";
import { Router, RoutingDecision } from "../../src/routing/router.ts";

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

describe("RoutingDecision.describe", () => {
  it("names the schedule and the selected Step", () => {
    const decision = new RoutingDecision({ kind: "schedule", schedule: "triage" }, ["triage"]);

    assert.equal(decision.describe(), "event schedule (triage) → triage");
  });

  it("says no route when no Step is selected", () => {
    const decision = new RoutingDecision({ kind: "schedule", schedule: "nightly" }, []);

    assert.equal(decision.describe(), "event schedule (nightly) → no route");
  });

  it("names the Step a dispatch event asks for", () => {
    const decision = new RoutingDecision({ kind: "dispatch", step: "triage" }, ["triage"]);

    assert.equal(decision.describe(), "event dispatch (triage) → triage");
  });

  it("lists every selected Step in selection order", () => {
    const decision = new RoutingDecision({ kind: "schedule", schedule: "morning" }, ["triage", "build"]);

    assert.equal(decision.describe(), "event schedule (morning) → triage, build");
  });
});
