import { z } from "zod";
import { ISSUE_PRIORITIES, ISSUE_STATUSES } from "../domain/issue.ts";
import type { StartedBuild } from "../steps/build-step.ts";
import { JobOutputFile } from "./job-output-file.ts";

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

  private static readonly FILE = new JobOutputFile(StartedBuildFile.SCHEMA, "started Build");

  static async write(startedBuildPath: string, startedBuild: StartedBuild): Promise<void> {
    await StartedBuildFile.FILE.write(startedBuildPath, startedBuild);
  }

  static async read(startedBuildPath: string): Promise<StartedBuild> {
    return StartedBuildFile.FILE.read(startedBuildPath);
  }
}
