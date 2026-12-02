import { FACTORY_LABELS } from "./factory-label.ts";
import type { Issue, IssuePriority } from "./issue.ts";
import type { IssueFieldWrites, TriageProposal } from "./triage-proposal.ts";

export interface TriageChanges {
  readonly fieldWrites: IssueFieldWrites;
  readonly labels: readonly string[];
  readonly rank?: number;
  readonly makeReady: boolean;
  readonly suggestions: readonly string[];
}

type IssueField = keyof IssueFieldWrites;

export class TriagePolicy {
  private static readonly ISSUE_FIELDS: readonly IssueField[] = ["title", "description", "priority"];

  private static readonly NO_PRIORITY: IssuePriority = "none";

  static apply(issue: Issue, proposal: TriageProposal): TriageChanges {
    const proposedFields = TriagePolicy.ISSUE_FIELDS.filter((field) => proposal.fieldWrites[field] !== undefined);
    const filledFields = proposedFields.filter((field) => !TriagePolicy.isEmpty(issue, field));
    const ownSuggestion = proposal.suggestion === undefined ? [] : [proposal.suggestion];
    const changes = {
      fieldWrites: TriagePolicy.writesToEmptyFields(issue, proposal.fieldWrites),
      labels: proposal.labels.filter((label) => !TriagePolicy.isFactoryLabel(label)),
      makeReady: proposal.ready && !issue.held && !issue.needsOwner,
      suggestions: [...filledFields.map((field) => TriagePolicy.suggestionFor(field, proposal.fieldWrites)), ...ownSuggestion],
    };
    const changesRank = proposal.rank !== undefined && proposal.rank !== issue.rank;
    if (!changesRank) return changes;
    return { ...changes, rank: proposal.rank };
  }

  private static writesToEmptyFields(issue: Issue, fieldWrites: IssueFieldWrites): IssueFieldWrites {
    const { title, description, priority } = fieldWrites;
    const writesTitle = title !== undefined && TriagePolicy.isEmpty(issue, "title");
    const writesDescription = description !== undefined && TriagePolicy.isEmpty(issue, "description");
    const writesPriority = priority !== undefined && TriagePolicy.isEmpty(issue, "priority");
    return {
      ...(writesTitle ? { title } : {}),
      ...(writesDescription ? { description } : {}),
      ...(writesPriority ? { priority } : {}),
    };
  }

  private static isFactoryLabel(label: string): boolean {
    return FACTORY_LABELS.some((factoryLabel) => factoryLabel === label);
  }

  private static isEmpty(issue: Issue, field: IssueField): boolean {
    if (field === "priority") return issue.priority === TriagePolicy.NO_PRIORITY;
    return issue[field].trim() === "";
  }

  private static suggestionFor(field: IssueField, fieldWrites: IssueFieldWrites): string {
    return `Suggested ${field}:\n\n${fieldWrites[field] ?? ""}`;
  }
}
