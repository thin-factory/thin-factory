import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export interface ProjectConfig {
  readonly tracker: { readonly provider: "linear"; readonly teamKey: string };
  readonly codeHost: { readonly provider: "github"; readonly repository: string };
  readonly harness: { readonly provider: "claude-code" };
  readonly checkCommands: readonly string[];
}

export interface LoadedProjectConfig {
  readonly config: ProjectConfig;
}

export class ProjectConfigLoader {
  static readonly CONFIG_PATH = ".factory/config.json";

  private static readonly SCHEMA: z.ZodType<ProjectConfig> = z
    .object({
      tracker: z.object({ provider: z.literal("linear"), teamKey: z.string().min(1) }),
      codeHost: z.object({ provider: z.literal("github"), repository: z.string().regex(/^[^/]+\/[^/]+$/) }),
      harness: z.object({ provider: z.literal("claude-code") }),
      checkCommands: z.array(z.string().min(1)),
    })
    .strict();

  private static readonly MISSING_FILE_CODE = "ENOENT";

  static async load(projectDirectory: string): Promise<LoadedProjectConfig> {
    const configText = await ProjectConfigLoader.readConfigText(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH));
    return { config: ProjectConfigLoader.SCHEMA.parse(JSON.parse(configText)) };
  }

  private static async readConfigText(configPath: string): Promise<string> {
    const configText = await ProjectConfigLoader.readOptionalFile(configPath);
    if (configText === undefined) throw new Error(`No Project Config at ${configPath}; run \`factory init\` to write one.`);
    return configText;
  }

  private static async readOptionalFile(filePath: string): Promise<string | undefined> {
    try {
      return await readFile(filePath, "utf8");
    } catch (error) {
      const isMissingFile = error instanceof Error && "code" in error && error.code === ProjectConfigLoader.MISSING_FILE_CODE;
      if (isMissingFile) return undefined;
      throw error;
    }
  }
}
