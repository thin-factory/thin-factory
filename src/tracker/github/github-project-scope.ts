import { z } from "zod";
import type { GithubProjectReference } from "../../project-config/project-config.ts";

export type GithubProjectNode = z.infer<typeof GithubProjectScope.PROJECT_NODE_SCHEMA>;

export type GithubProjectItem = z.infer<typeof GithubProjectScope.PROJECT_ITEM_SCHEMA>;

export class GithubProjectScope {
  static readonly NO_STATUS = "no Status";

  static readonly PROJECT_NODE_SCHEMA = z.object({ number: z.number(), owner: z.object({ login: z.string().optional() }) });

  static readonly PROJECT_ITEM_SCHEMA = z.object({ project: GithubProjectScope.PROJECT_NODE_SCHEMA, fieldValueByName: z.object({ name: z.string().nullable() }).nullable() });

  private static readonly ISSUE_NUMBER_PATTERN = /^[1-9]\d*$/;

  readonly project: GithubProjectReference;

  readonly repository: string;

  constructor(project: GithubProjectReference, repository: string) {
    this.project = project;
    this.repository = repository;
  }

  get projectName(): string {
    return `${this.project.organization}/${String(this.project.number)}`;
  }

  issueNumberOf(identifier: string): number | undefined {
    if (!GithubProjectScope.ISSUE_NUMBER_PATTERN.test(identifier)) return undefined;
    return Number(identifier);
  }

  issueVariablesOf(issueNumber: number): Record<string, unknown> {
    const [owner, name] = this.repository.split("/");
    return { owner, name, number: issueNumber };
  }

  isThisProject(projectNode: GithubProjectNode): boolean {
    const isSameOrganization = projectNode.owner.login?.toLowerCase() === this.project.organization.toLowerCase();
    return isSameOrganization && projectNode.number === this.project.number;
  }

  isThisRepository(nameWithOwner: string): boolean {
    return nameWithOwner.toLowerCase() === this.repository.toLowerCase();
  }

  statusOnThisProject(projectItems: readonly GithubProjectItem[]): string | undefined {
    const projectItem = projectItems.find((item) => this.isThisProject(item.project));
    if (projectItem === undefined) return undefined;
    return projectItem.fieldValueByName?.name ?? GithubProjectScope.NO_STATUS;
  }
}
