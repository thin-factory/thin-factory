import { ISSUE_PRIORITIES, type Issue } from "./issue.ts";

export class NextIssueSelector {
  static select(readyIssues: readonly Issue[]): Issue | undefined {
    const eligibleIssues = readyIssues.filter((issue) => NextIssueSelector.isEligible(issue));
    return eligibleIssues.toSorted((left, right) => NextIssueSelector.compare(left, right))[0];
  }

  private static isEligible(issue: Issue): boolean {
    return !issue.held;
  }

  private static compare(left: Issue, right: Issue): number {
    const priorityDifference = ISSUE_PRIORITIES.indexOf(left.priority) - ISSUE_PRIORITIES.indexOf(right.priority);
    if (priorityDifference !== 0) return priorityDifference;
    return left.rank - right.rank;
  }
}
