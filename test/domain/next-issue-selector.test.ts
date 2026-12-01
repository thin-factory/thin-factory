import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Issue, IssuePriority, IssueStatus } from "../../src/domain/issue.ts";
import { NextIssueSelector } from "../../src/domain/next-issue-selector.ts";

function readyIssue(identifier: string, priority: IssuePriority, rank: number): Issue {
  return {
    id: `id-${identifier}`,
    identifier,
    title: `Title of ${identifier}`,
    description: `Description of ${identifier}`,
    status: "Ready",
    priority,
    rank,
    held: false,
    blockers: [],
  };
}

const OPEN_BLOCKER_STATUSES: readonly IssueStatus[] = ["Backlog", "Ready", "Building", "In Review"];

function blockedReadyIssue(identifier: string, blockerStatuses: readonly IssueStatus[]): Issue {
  const blockers = blockerStatuses.map((status, index) => ({ id: `blocker-${String(index)}`, status }));
  return { ...readyIssue(identifier, "urgent", 1), blockers };
}

describe("NextIssueSelector.select", () => {
  it("returns undefined when there are no Issues", () => {
    assert.equal(NextIssueSelector.select([]), undefined);
  });

  it("picks the higher priority", () => {
    const issues = [
      readyIssue("FAC-1", "low", 1),
      readyIssue("FAC-2", "medium", 2),
      readyIssue("FAC-3", "urgent", 3),
      readyIssue("FAC-4", "high", 4),
    ];

    assert.equal(NextIssueSelector.select(issues)?.identifier, "FAC-3");
  });

  it("falls back to the lower rank on equal priority", () => {
    const issues = [readyIssue("FAC-1", "high", 7), readyIssue("FAC-2", "high", 2)];

    assert.equal(NextIssueSelector.select(issues)?.identifier, "FAC-2");
  });

  it("sorts no priority after low", () => {
    const issues = [readyIssue("FAC-1", "none", 1), readyIssue("FAC-2", "low", 9)];

    assert.equal(NextIssueSelector.select(issues)?.identifier, "FAC-2");
  });

  it("never picks a Held Issue, even at the top priority", () => {
    const heldIssue = { ...readyIssue("FAC-1", "urgent", 1), held: true };

    assert.equal(NextIssueSelector.select([heldIssue]), undefined);
  });

  it("picks the next Issue when the top one is Held", () => {
    const issues = [{ ...readyIssue("FAC-1", "urgent", 1), held: true }, readyIssue("FAC-2", "low", 2)];

    assert.equal(NextIssueSelector.select(issues)?.identifier, "FAC-2");
  });

  for (const blockerStatus of OPEN_BLOCKER_STATUSES) {
    it(`skips an Issue with a Blocker in ${blockerStatus}`, () => {
      const blockedIssue = blockedReadyIssue("FAC-1", [blockerStatus]);

      assert.equal(NextIssueSelector.select([blockedIssue]), undefined);
    });
  }

  it("picks an Issue whose Blockers are all Done or Canceled", () => {
    const unblockedIssue = blockedReadyIssue("FAC-1", ["Done", "Canceled"]);

    assert.equal(NextIssueSelector.select([unblockedIssue])?.identifier, "FAC-1");
  });

  it("picks the next Issue when the top one is Blocked", () => {
    const issues = [blockedReadyIssue("FAC-1", ["Done", "Building"]), readyIssue("FAC-2", "low", 2)];

    assert.equal(NextIssueSelector.select(issues)?.identifier, "FAC-2");
  });
});
