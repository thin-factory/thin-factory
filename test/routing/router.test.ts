import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PullRequestClosedEvent, PullRequestCommentEvent, PullRequestOpenedEvent, PullRequestReviewEvent } from "../../src/routing/thin-factory-event.ts";
import { RouteTable } from "../../src/routing/route-table.ts";
import { Router, RoutingDecision, type RoleDirectory } from "../../src/routing/router.ts";

const NO_ROLES: RoleDirectory = { owners: [], builder: undefined, continuousIntegration: "present" };

describe("Router.select", () => {
  const router = new Router(RouteTable.default(), NO_ROLES);

  it("selects Triage for the triage schedule", () => {
    assert.deepEqual(router.select({ kind: "schedule", schedule: "triage" }).steps, ["triage"]);
  });

  it("selects Build for the build schedule", () => {
    assert.deepEqual(router.select({ kind: "schedule", schedule: "build" }).steps, ["build"]);
  });

  it("selects the fix Step for the fix schedule", () => {
    assert.deepEqual(router.select({ kind: "schedule", schedule: "fix" }).steps, ["fix"]);
  });

  it("selects no Step for a schedule no Route names", () => {
    assert.deepEqual(router.select({ kind: "schedule", schedule: "nightly" }).steps, []);
  });
});

describe("Router.select step filter", () => {
  it("selects only the Step a dispatch event asks for", () => {
    const decision = new Router(RouteTable.default(), NO_ROLES).select({ kind: "dispatch", step: "triage" });

    assert.deepEqual(decision.steps, ["triage"]);
  });

  it("selects the fix Step for a dispatch of the fix Step", () => {
    const decision = new Router(RouteTable.default(), NO_ROLES).select({ kind: "dispatch", step: "fix" });

    assert.equal(decision.describe(), "event dispatch (fix) → fix");
  });

  it("never matches a step filter against an event without a Step", () => {
    const stepFilteredTable = RouteTable.parse("- on: schedule\n  step: build\n  when: { step: gate }\n");

    const decision = new Router(stepFilteredTable, NO_ROLES).select({ kind: "schedule", schedule: "triage" });

    assert.deepEqual(decision.steps, []);
  });
});

describe("Router.select with the default route table for the Owner Decision", () => {
  const router = new Router(RouteTable.default(), { owners: ["mohasarc"], builder: "thin-factory-builder", continuousIntegration: "present" });
  const ownerActedEvents: readonly (PullRequestReviewEvent | PullRequestCommentEvent | PullRequestClosedEvent)[] = [
    { kind: "pr.review", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc", state: "approved" },
    { kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" },
    { kind: "pr.closed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" },
  ];

  for (const ownerActedEvent of ownerActedEvents) {
    it(`selects the Owner Decision for ${ownerActedEvent.kind} by an Owner on a Thin Factory PR`, () => {
      assert.deepEqual(router.select(ownerActedEvent).steps, ["owner-decision"]);
    });

    it(`selects no Step for ${ownerActedEvent.kind} by a non-Owner on a Thin Factory PR`, () => {
      assert.deepEqual(router.select({ ...ownerActedEvent, actor: "thin-factory-builder" }).steps, []);
    });

    it(`selects no Step for ${ownerActedEvent.kind} by an Owner on another PR`, () => {
      assert.deepEqual(router.select({ ...ownerActedEvent, pullRequest: { number: 58, branch: "feature/x" } }).steps, []);
    });
  }

  it("selects the Owner Decision for a merged Thin Factory PR, whatever its author", () => {
    const builderMerged = router.select({ kind: "pr.merged", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" } });
    const strangerMerged = router.select({ kind: "pr.merged", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "someone-else" } });

    assert.deepEqual(builderMerged.steps, ["owner-decision"]);
    assert.deepEqual(strangerMerged.steps, ["owner-decision"]);
  });

  it("selects no Step for another merged PR", () => {
    const decision = router.select({ kind: "pr.merged", pullRequest: { number: 57, branch: "feature/x", author: "mohasarc" } });

    assert.deepEqual(decision.steps, []);
  });
});

describe("Router.select pr.branch filter", () => {
  const branchFilteredTable = RouteTable.parse(
    "- on: pr.comment\n  step: owner-decision\n  when: { pr.branch: 'thin-factory/*' }\n" +
      "- on: pr.comment\n  step: gate\n  when: { pr.branch: release/1 }\n",
  );
  const router = new Router(branchFilteredTable, NO_ROLES);

  it("matches every branch under thin-factory/ against the thin-factory/* glob", () => {
    const decision = router.select({ kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" });

    assert.deepEqual(decision.steps, ["owner-decision"]);
  });

  it("matches a branch outside thin-factory/ against no glob", () => {
    const decision = router.select({ kind: "pr.comment", pullRequest: { number: 57, branch: "feature/x" }, actor: "mohasarc" });

    assert.deepEqual(decision.steps, []);
  });

  it("matches an exact branch only by its full name", () => {
    const exactDecision = router.select({ kind: "pr.comment", pullRequest: { number: 57, branch: "release/1" }, actor: "mohasarc" });
    const longerDecision = router.select({ kind: "pr.comment", pullRequest: { number: 57, branch: "release/10" }, actor: "mohasarc" });

    assert.deepEqual(exactDecision.steps, ["gate"]);
    assert.deepEqual(longerDecision.steps, []);
  });

  it("never matches a pr.branch filter against an event without a PR", () => {
    const filteredMainTable = RouteTable.parse("- on: main.moved\n  step: gate\n  when: { pr.branch: 'thin-factory/*' }\n");

    const decision = new Router(filteredMainTable, NO_ROLES).select({ kind: "main.moved" });

    assert.deepEqual(decision.steps, []);
  });
});

describe("Router.select with the default route table for the Gate", () => {
  const router = new Router(RouteTable.default(), NO_ROLES);

  it("selects the Gate when checks complete on a Thin Factory PR", () => {
    const decision = router.select({ kind: "checks.completed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, conclusion: "success" });

    assert.deepEqual(decision.steps, ["gate"]);
  });

  it("selects no Step when checks complete on another PR", () => {
    const decision = router.select({ kind: "checks.completed", pullRequest: { number: 57, branch: "feature/x" }, conclusion: "success" });

    assert.deepEqual(decision.steps, []);
  });

  it("selects the Gate when the default branch moves", () => {
    assert.deepEqual(router.select({ kind: "main.moved" }).steps, ["gate"]);
  });

  const thinFactoryPullRequestOpened: PullRequestOpenedEvent = {
    kind: "pr.opened",
    pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" },
    actor: "thin-factory-builder",
  };

  it("selects the Gate when a Thin Factory PR opens in a Project without CI", () => {
    const decision = new Router(RouteTable.default(), { ...NO_ROLES, continuousIntegration: "absent" }).select(thinFactoryPullRequestOpened);

    assert.deepEqual(decision.steps, ["gate"]);
  });

  it("selects no Step when a Thin Factory PR opens in a Project with CI", () => {
    const decision = new Router(RouteTable.default(), { ...NO_ROLES, continuousIntegration: "present" }).select(thinFactoryPullRequestOpened);

    assert.deepEqual(decision.steps, []);
  });

  it("selects no Step when another PR opens in a Project without CI", () => {
    const decision = new Router(RouteTable.default(), { ...NO_ROLES, continuousIntegration: "absent" }).select({
      ...thinFactoryPullRequestOpened,
      pullRequest: { number: 58, branch: "feature/x", author: "mohasarc" },
    });

    assert.deepEqual(decision.steps, []);
  });
});

describe("Router.select actor filter", () => {
  const actorFilteredTable = RouteTable.parse(
    "- on: pr.comment\n  step: owner-decision\n  when: { actor: owner }\n" +
      "- on: pr.comment\n  step: gate\n  when: { actor: any }\n",
  );
  const router = new Router(actorFilteredTable, { owners: ["mohasarc"], builder: "thin-factory-builder", continuousIntegration: "present" });

  it("matches an Owner as the owner actor", () => {
    const decision = router.select({ kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" });

    assert.deepEqual(decision.steps, ["owner-decision", "gate"]);
  });

  it("matches an Owner login whatever its case", () => {
    const decision = router.select({ kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "MoHasarc" });

    assert.deepEqual(decision.steps, ["owner-decision", "gate"]);
  });

  it("matches anyone else only as the any actor", () => {
    const decision = router.select({ kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "thin-factory-builder" });

    assert.deepEqual(decision.steps, ["gate"]);
  });

  it("never matches the owner actor against an event without an actor", () => {
    const ownerMergedTable = RouteTable.parse("- on: pr.merged\n  step: owner-decision\n  when: { actor: owner }\n");

    const decision = new Router(ownerMergedTable, { owners: ["mohasarc"], builder: undefined, continuousIntegration: "present" }).select({
      kind: "pr.merged",
      pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "mohasarc" },
    });

    assert.deepEqual(decision.steps, []);
  });
});

describe("Router.select pr.author filter", () => {
  const authorFilteredTable = RouteTable.parse(
    "- on: pr.opened\n  step: gate\n  when: { pr.author: builder }\n" +
      "- on: pr.opened\n  step: owner-decision\n  when: { pr.author: owner }\n" +
      "- on: pr.opened\n  step: triage\n  when: { pr.author: any }\n",
  );
  const router = new Router(authorFilteredTable, { owners: ["mohasarc"], builder: "Thin-Factory-Builder", continuousIntegration: "present" });

  function openedBy(author: string): PullRequestOpenedEvent {
    return { kind: "pr.opened", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author }, actor: author };
  }

  it("matches the Builder login, whatever its case, as the builder author", () => {
    assert.deepEqual(router.select(openedBy("thin-factory-builder")).steps, ["gate", "triage"]);
  });

  it("matches an Owner as the owner author", () => {
    assert.deepEqual(router.select(openedBy("MOHASARC")).steps, ["owner-decision", "triage"]);
  });

  it("matches anyone else only as the any author", () => {
    assert.deepEqual(router.select(openedBy("someone-else")).steps, ["triage"]);
  });

  it("matches nobody as the builder author when no Builder login is configured", () => {
    const decision = new Router(authorFilteredTable, { owners: [], builder: undefined, continuousIntegration: "present" }).select(openedBy("thin-factory-builder"));

    assert.deepEqual(decision.steps, ["triage"]);
  });

  it("never matches the builder author against an event without a PR author", () => {
    const builderCommentTable = RouteTable.parse("- on: pr.comment\n  step: gate\n  when: { pr.author: builder }\n");

    const decision = new Router(builderCommentTable, { owners: [], builder: "thin-factory-builder", continuousIntegration: "present" }).select({
      kind: "pr.comment",
      pullRequest: { number: 57, branch: "thin-factory/KUD-42" },
      actor: "thin-factory-builder",
    });

    assert.deepEqual(decision.steps, []);
  });
});

describe("Router.select ci filter", () => {
  const ciFilteredTable = RouteTable.parse(
    "- on: main.moved\n  step: gate\n  when: { ci: absent }\n" +
      "- on: main.moved\n  step: build\n  when: { ci: present }\n",
  );

  it("matches ci absent only for a Project without CI workflows", () => {
    const decision = new Router(ciFilteredTable, { ...NO_ROLES, continuousIntegration: "absent" }).select({ kind: "main.moved" });

    assert.deepEqual(decision.steps, ["gate"]);
  });

  it("matches ci present only for a Project with CI workflows", () => {
    const decision = new Router(ciFilteredTable, { ...NO_ROLES, continuousIntegration: "present" }).select({ kind: "main.moved" });

    assert.deepEqual(decision.steps, ["build"]);
  });
});

describe("Router.select with overlapping Routes", () => {
  it("selects each Step once when several of its Routes match", () => {
    const overlappingTable = RouteTable.parse(
      "- on: schedule\n  step: triage\n  when: { schedule: triage }\n- on: schedule\n  step: triage\n  when: {}\n",
    );

    const decision = new Router(overlappingTable, NO_ROLES).select({ kind: "schedule", schedule: "triage" });

    assert.deepEqual(decision.steps, ["triage"]);
  });
});

describe("Router.select determinism", () => {
  const REPEATED_SELECTIONS = 5;

  it("gives the same decision every time for the same event and route table", () => {
    const event: PullRequestCommentEvent = { kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" };
    const roles: RoleDirectory = { owners: ["mohasarc"], builder: "thin-factory-builder", continuousIntegration: "absent" };

    const descriptions = Array.from({ length: REPEATED_SELECTIONS }, () => new Router(RouteTable.default(), roles).select(event).describe());

    assert.deepEqual(new Set(descriptions), new Set(["event pr.comment (pr thin-factory/KUD-42, actor mohasarc) → owner-decision"]));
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

  it("names the PR branch and actor of a PR comment, as in spec §8.10", () => {
    const decision = new RoutingDecision({ kind: "pr.comment", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" }, ["owner-decision"]);

    assert.equal(decision.describe(), "event pr.comment (pr thin-factory/KUD-42, actor mohasarc) → owner-decision");
  });

  it("names the PR author and actor of an opened PR", () => {
    const decision = new RoutingDecision(
      { kind: "pr.opened", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" }, actor: "thin-factory-builder" },
      ["gate"],
    );

    assert.equal(decision.describe(), "event pr.opened (pr thin-factory/KUD-42, author thin-factory-builder, actor thin-factory-builder) → gate");
  });

  it("names the review state of a PR review", () => {
    const decision = new RoutingDecision({ kind: "pr.review", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc", state: "approved" }, []);

    assert.equal(decision.describe(), "event pr.review (pr thin-factory/KUD-42, actor mohasarc, state approved) → no route");
  });

  it("names the actor of a closed PR", () => {
    const decision = new RoutingDecision({ kind: "pr.closed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, actor: "mohasarc" }, []);

    assert.equal(decision.describe(), "event pr.closed (pr thin-factory/KUD-42, actor mohasarc) → no route");
  });

  it("names the PR author of a merged PR", () => {
    const decision = new RoutingDecision({ kind: "pr.merged", pullRequest: { number: 57, branch: "thin-factory/KUD-42", author: "thin-factory-builder" } }, []);

    assert.equal(decision.describe(), "event pr.merged (pr thin-factory/KUD-42, author thin-factory-builder) → no route");
  });

  it("names the conclusion of completed checks", () => {
    const decision = new RoutingDecision({ kind: "checks.completed", pullRequest: { number: 57, branch: "thin-factory/KUD-42" }, conclusion: "success" }, ["gate"]);

    assert.equal(decision.describe(), "event checks.completed (pr thin-factory/KUD-42, conclusion success) → gate");
  });

  it("prints no detail for an event without fields", () => {
    const decision = new RoutingDecision({ kind: "main.moved" }, ["gate"]);

    assert.equal(decision.describe(), "event main.moved → gate");
  });
});
