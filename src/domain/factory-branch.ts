export class FactoryBranch {
  private static readonly PREFIX = "factory/";

  static forIssue(identifier: string): string {
    return `${FactoryBranch.PREFIX}${identifier}`;
  }

  static issueIdentifier(branch: string): string | undefined {
    if (!branch.startsWith(FactoryBranch.PREFIX)) return undefined;
    const identifier = branch.slice(FactoryBranch.PREFIX.length);
    if (identifier === "") return undefined;
    return identifier;
  }
}
