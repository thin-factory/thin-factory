import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { ISSUE_PRIORITIES, ISSUE_STATUSES } from "../domain/issue.ts";
import type { StartedBuild } from "../steps/build-step.ts";

export class StartedBuildFile {
  private static readonly SCHEMA: z.ZodType<StartedBuild> = z.object({
    issue: z.object({
      id: z.string().min(1),
      identifier: z.string().min(1),
      title: z.string(),
      description: z.string(),
      status: z.enum(ISSUE_STATUSES),
      priority: z.enum(ISSUE_PRIORITIES),
      rank: z.number(),
      held: z.boolean(),
      blockers: z.array(z.object({ id: z.string().min(1), status: z.enum(ISSUE_STATUSES) })),
    }),
    branch: z.string().min(1),
    startedAt: z.iso.datetime(),
  });

  static async write(startedBuildPath: string, startedBuild: StartedBuild): Promise<void> {
    await writeFile(startedBuildPath, `${JSON.stringify(startedBuild)}\n`);
  }

  static async read(startedBuildPath: string): Promise<StartedBuild> {
    const startedBuildText = await readFile(startedBuildPath, "utf8");
    const validation = StartedBuildFile.SCHEMA.safeParse(JSON.parse(startedBuildText));
    if (!validation.success) throw new Error(`Invalid started Build at ${startedBuildPath}:\n${z.prettifyError(validation.error)}`);
    return validation.data;
  }
}
