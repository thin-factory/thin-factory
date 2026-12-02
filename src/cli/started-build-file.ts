import { z } from "zod";
import type { StartedBuild } from "../steps/build-step.ts";
import { IssueSchema } from "./issue-schema.ts";
import { JobOutputFile } from "./job-output-file.ts";

export class StartedBuildFile {
  private static readonly SCHEMA: z.ZodType<StartedBuild> = z.object({
    issue: IssueSchema.SCHEMA,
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
