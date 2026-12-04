export class ThinFactoryBranch {
  private static readonly PREFIX = "thin-factory/";

  static issueIdentifierOf(branch: string): string | undefined {
    const isThinFactoryBranch = branch.startsWith(ThinFactoryBranch.PREFIX) && branch.length > ThinFactoryBranch.PREFIX.length;
    if (!isThinFactoryBranch) return undefined;
    return branch.slice(ThinFactoryBranch.PREFIX.length);
  }
}
