import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RouteTable } from "../../src/routing/route-table.ts";

describe("RouteTable.default", () => {
  it("holds every row of the spec §7.4 default route table", () => {
    assert.deepEqual(RouteTable.default().routes, [
      { on: "schedule", step: "triage", when: { schedule: "triage" } },
      { on: "schedule", step: "build", when: { schedule: "build" } },
      { on: "schedule", step: "fix", when: { schedule: "fix" } },
      { on: "dispatch", step: "triage", when: { step: "triage" } },
      { on: "dispatch", step: "build", when: { step: "build" } },
      { on: "dispatch", step: "fix", when: { step: "fix" } },
      { on: "dispatch", step: "gate", when: { step: "gate" } },
      { on: "dispatch", step: "owner-decision", when: { step: "owner-decision" } },
      { on: "checks.completed", step: "gate", when: { pullRequestBranch: "thin-factory/*" } },
      { on: "pr.opened", step: "gate", when: { pullRequestBranch: "thin-factory/*", continuousIntegration: "absent" } },
      { on: "main.moved", step: "gate", when: {} },
      { on: "pr.review", step: "owner-decision", when: { pullRequestBranch: "thin-factory/*", actor: "owner" } },
      { on: "pr.comment", step: "owner-decision", when: { pullRequestBranch: "thin-factory/*", actor: "owner" } },
      { on: "pr.closed", step: "owner-decision", when: { pullRequestBranch: "thin-factory/*", actor: "owner" } },
      { on: "pr.merged", step: "owner-decision", when: { pullRequestBranch: "thin-factory/*" } },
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
    const branchFilteredRoute = "- on: checks.completed\n  step: gate\n  when: { pr.branch: 'thin-factory/*' }\n";

    assert.deepEqual(RouteTable.parse(branchFilteredRoute).routes, [{ on: "checks.completed", step: "gate", when: { pullRequestBranch: "thin-factory/*" } }]);
  });

  it("reads the actor filter", () => {
    const actorFilteredRoute = "- on: pr.comment\n  step: owner-decision\n  when: { actor: owner }\n";

    assert.deepEqual(RouteTable.parse(actorFilteredRoute).routes, [{ on: "pr.comment", step: "owner-decision", when: { actor: "owner" } }]);
  });

  it("rejects an actor role other than owner or any, naming the filter", () => {
    const builderActorRoute = "- on: pr.comment\n  step: owner-decision\n  when: { actor: builder }\n";

    assert.throws(() => RouteTable.parse(builderActorRoute), /actor/);
  });

  it("reads the pr.author filter", () => {
    const authorFilteredRoute = "- on: pr.merged\n  step: owner-decision\n  when: { pr.author: builder }\n";

    assert.deepEqual(RouteTable.parse(authorFilteredRoute).routes, [{ on: "pr.merged", step: "owner-decision", when: { pullRequestAuthor: "builder" } }]);
  });

  it("reads the ci filter", () => {
    const ciFilteredRoute = "- on: pr.opened\n  step: gate\n  when: { ci: absent }\n";

    assert.deepEqual(RouteTable.parse(ciFilteredRoute).routes, [{ on: "pr.opened", step: "gate", when: { continuousIntegration: "absent" } }]);
  });
});
