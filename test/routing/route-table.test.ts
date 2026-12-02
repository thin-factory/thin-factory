import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RouteTable } from "../../src/routing/route-table.ts";

describe("RouteTable.default", () => {
  it("holds every row of the spec §7.4 default route table", () => {
    assert.deepEqual(RouteTable.default().routes, [
      { on: "schedule", step: "triage", when: { schedule: "triage" } },
      { on: "schedule", step: "build", when: { schedule: "build" } },
      { on: "dispatch", step: "triage", when: { step: "triage" } },
      { on: "dispatch", step: "build", when: { step: "build" } },
      { on: "dispatch", step: "gate", when: { step: "gate" } },
      { on: "dispatch", step: "owner-decision", when: { step: "owner-decision" } },
      { on: "checks.completed", step: "gate", when: { pullRequestBranch: "factory/*" } },
      { on: "main.moved", step: "gate", when: {} },
    ]);
  });
});

describe("RouteTable.parse", () => {
  it("rejects a Route filter outside the closed filter set, naming it", () => {
    const routeWithUnknownFilter = "- on: schedule\n  step: triage\n  when: { branch: main }\n";

    assert.throws(() => RouteTable.parse(routeWithUnknownFilter), /branch/);
  });

  it("reads a Route without filters as matching every event of its kind", () => {
    const routeWithoutFilters = "- on: main.moved\n  step: gate\n";

    assert.deepEqual(RouteTable.parse(routeWithoutFilters).routes, [{ on: "main.moved", step: "gate", when: {} }]);
  });

  it("rejects a Route key outside on, step and when, naming it", () => {
    const routeWithMisspelledFilters = "- on: schedule\n  step: triage\n  wen: { schedule: triage }\n";

    assert.throws(() => RouteTable.parse(routeWithMisspelledFilters), /wen/);
  });

  it("reads the pr.branch filter", () => {
    const branchFilteredRoute = "- on: checks.completed\n  step: gate\n  when: { pr.branch: 'factory/*' }\n";

    assert.deepEqual(RouteTable.parse(branchFilteredRoute).routes, [{ on: "checks.completed", step: "gate", when: { pullRequestBranch: "factory/*" } }]);
  });
});
