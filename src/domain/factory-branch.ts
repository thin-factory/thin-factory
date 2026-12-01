export class FactoryBranch {
  private static readonly PREFIX = "factory/";

  static forIssue(identifier: string): string {
    return `${FactoryBranch.PREFIX}${identifier}`;
  }
}
