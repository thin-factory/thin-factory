import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ProjectConfigLoader } from "../config/project-config.ts";
import type { FactoryLabel } from "../domain/factory-label.ts";
import type { IssueStatus } from "../domain/issue.ts";
import type { Tracker } from "../ports/tracker.ts";

export interface InitOptions {
  readonly teamKey: string;
  readonly repository: string;
}

export interface InitOutcome {
  readonly configWritten: boolean;
  readonly createdStatuses: readonly IssueStatus[];
  readonly createdLabels: readonly FactoryLabel[];
  readonly secretSetupCommands: readonly string[];
}

type SecretScope = "factory-environment" | "repository";

interface RequiredSecret {
  readonly name: string;
  readonly scope: SecretScope;
}

export class InitStep {
  private static readonly ENVIRONMENT_NAME = "factory";

  private static readonly REQUIRED_SECRETS: readonly RequiredSecret[] = [
    { name: "LINEAR_API_KEY", scope: "factory-environment" },
    { name: "FACTORY_GITHUB_TOKEN", scope: "factory-environment" },
    { name: "CLAUDE_CODE_OAUTH_TOKEN", scope: "repository" },
  ];

  private static readonly CONFIG_TEMPLATE = new URL("../../templates/project-config.json", import.meta.url);

  private static readonly TEAM_KEY_PLACEHOLDER = '"{{teamKey}}"';

  private static readonly REPOSITORY_PLACEHOLDER = '"{{repository}}"';

  private static readonly CREATE_ONLY_FLAG = "wx";

  private static readonly FILE_EXISTS_CODE = "EEXIST";

  private readonly tracker: Tracker;
  private readonly projectDirectory: string;

  constructor(tracker: Tracker, projectDirectory: string) {
    this.tracker = tracker;
    this.projectDirectory = projectDirectory;
  }

  async run(options: InitOptions): Promise<InitOutcome> {
    const configWritten = await this.writeConfig(options);
    await InitStep.writeUnlessPresent(path.join(this.projectDirectory, ProjectConfigLoader.GUIDANCE_PATH), "");
    const statuses = await this.tracker.ensureStatuses();
    const labels = await this.tracker.ensureLabels();
    const secretSetupCommands = InitStep.secretSetupCommands(options.repository);
    return { configWritten, createdStatuses: statuses.created, createdLabels: labels.created, secretSetupCommands };
  }

  private static secretSetupCommands(repository: string): string[] {
    const environmentPath = `repos/${repository}/environments/${InitStep.ENVIRONMENT_NAME}`;
    const defaultBranch = `"$(gh repo view ${repository} --json defaultBranchRef --jq .defaultBranchRef.name)"`;
    return [
      `gh api --method PUT ${environmentPath} -F "deployment_branch_policy[protected_branches]=false" -F "deployment_branch_policy[custom_branch_policies]=true"`,
      `gh api --method POST ${environmentPath}/deployment-branch-policies -f type=branch -f name=${defaultBranch}`,
      ...InitStep.REQUIRED_SECRETS.map((secret) => InitStep.secretSetCommand(secret, repository)),
    ];
  }

  private static secretSetCommand(secret: RequiredSecret, repository: string): string {
    if (secret.scope === "repository") return `gh secret set ${secret.name} --repo ${repository}`;
    return `gh secret set ${secret.name} --env ${InitStep.ENVIRONMENT_NAME} --repo ${repository}`;
  }

  private async writeConfig(options: InitOptions): Promise<boolean> {
    const configPath = path.join(this.projectDirectory, ProjectConfigLoader.CONFIG_PATH);
    await mkdir(path.dirname(configPath), { recursive: true });
    return InitStep.writeUnlessPresent(configPath, await InitStep.configText(options));
  }

  private static async writeUnlessPresent(filePath: string, text: string): Promise<boolean> {
    try {
      await writeFile(filePath, text, { flag: InitStep.CREATE_ONLY_FLAG });
      return true;
    } catch (error) {
      const isPresent = error instanceof Error && "code" in error && error.code === InitStep.FILE_EXISTS_CODE;
      if (isPresent) return false;
      throw error;
    }
  }

  private static async configText(options: InitOptions): Promise<string> {
    const template = await readFile(InitStep.CONFIG_TEMPLATE, "utf8");
    return template
      .replace(InitStep.TEAM_KEY_PLACEHOLDER, () => JSON.stringify(options.teamKey))
      .replace(InitStep.REPOSITORY_PLACEHOLDER, () => JSON.stringify(options.repository));
  }
}
