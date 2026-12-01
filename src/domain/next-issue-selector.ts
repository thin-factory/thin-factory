import { ISSUE_PRIORITIES, type Issue, type IssueBlocker, type IssueStatus } from "./issue.ts";

export class NextIssueSelector {
  private static readonly CLOSED_STATUSES: readonly IssueStatus[] = ["Done", "Canceled"];

  static select(readyIssues: readonly Issue[]): Issue | undefined {
    const eligibleIssues = readyIssues.filter((issue) => NextIssueSelector.isEligible(issue));
    return eligibleIssues.toSorted((left, right) => NextIssueSelector.compare(left, right))[0];
  }

  private static isEligible(issue: Issue): boolean {
    const isBlocked = issue.blockers.some((blocker) => NextIssueSelector.isOpen(blocker));
    return !issue.held && !isBlocked;
  }

  private static isOpen(blocker: IssueBlocker): boolean {
    return !NextIssueSelector.CLOSED_STATUSES.includes(blocker.status);
  }

  private static compare(left: Issue, right: Issue): number {
    const priorityDifference = ISSUE_PRIORITIES.indexOf(left.priority) - ISSUE_PRIORITIES.indexOf(right.priority);
    if (priorityDifference !== 0) return priorityDifference;
    return left.rank - right.rank;
  }
}
