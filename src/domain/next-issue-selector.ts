import { ISSUE_PRIORITIES, type Issue } from "./issue.ts";

export class NextIssueSelector {
  static select(readyIssues: readonly Issue[]): Issue | undefined {
    return readyIssues.toSorted((left, right) => NextIssueSelector.compare(left, right))[0];
  }

  private static compare(left: Issue, right: Issue): number {
    const priorityDifference = ISSUE_PRIORITIES.indexOf(left.priority) - ISSUE_PRIORITIES.indexOf(right.priority);
    if (priorityDifference !== 0) return priorityDifference;
    return left.rank - right.rank;
  }
}
