import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { DEFAULT_CAPS, type Caps } from "../domain/caps.ts";

export interface ProjectConfig {
  readonly tracker: { readonly provider: "linear"; readonly teamKey: string };
  readonly codeHost: { readonly provider: "github"; readonly repository: string };
  readonly harness: { readonly provider: "claude-code" };
  readonly checkCommands: readonly string[];
  readonly owners: readonly string[];
  readonly caps: Caps;
  readonly priorities: readonly string[];
  readonly ciWorkflow?: string;
}

export interface LoadedProjectConfig {
  readonly config: ProjectConfig;
  readonly guidance?: string;
}

export class ProjectConfigLoader {
  static readonly CONFIG_PATH = ".factory/config.json";

  private static readonly CAPS_SCHEMA = z
    .object({
      maxBuilding: z.int().positive().exactOptional(),
      maxInReview: z.int().positive().exactOptional(),
      maxBuildsPerDay: z.int().positive().exactOptional(),
    })
    .strict()
    .optional()
    .transform((caps): Caps => ({ ...DEFAULT_CAPS, ...caps }));

  private static readonly SCHEMA: z.ZodType<ProjectConfig> = z
    .object({
      tracker: z.object({ provider: z.literal("linear"), teamKey: z.string().min(1) }),
      codeHost: z.object({ provider: z.literal("github"), repository: z.string().regex(/^[^/]+\/[^/]+$/) }),
      harness: z.object({ provider: z.literal("claude-code") }),
      checkCommands: z.array(z.string().min(1)),
      owners: z.array(z.string().min(1)).min(1),
      caps: ProjectConfigLoader.CAPS_SCHEMA,
      priorities: z.array(z.string().min(1)).default([]),
      ciWorkflow: z.string().min(1).exactOptional(),
    })
    .strict();

  static readonly GUIDANCE_PATH = ".factory/guidance.md";

  private static readonly MISSING_FILE_CODE = "ENOENT";

  static async load(projectDirectory: string): Promise<LoadedProjectConfig> {
    const configPath = path.join(projectDirectory, ProjectConfigLoader.CONFIG_PATH);
    const configText = await ProjectConfigLoader.readConfigText(configPath);
    const validation = ProjectConfigLoader.SCHEMA.safeParse(JSON.parse(configText));
    if (!validation.success) throw new Error(`Invalid Project Config at ${configPath}:\n${z.prettifyError(validation.error)}`);
    const guidance = await ProjectConfigLoader.readOptionalFile(path.join(projectDirectory, ProjectConfigLoader.GUIDANCE_PATH));
    if (guidance === undefined) return { config: validation.data };
    return { config: validation.data, guidance };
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
