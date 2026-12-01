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

  static async load(projectDirectory: string): Promise<LoadedProjectConfig> {
    const configText = await readFile(path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH), "utf8");
    return { config: ProjectConfigLoader.SCHEMA.parse(JSON.parse(configText)) };
  }
}
