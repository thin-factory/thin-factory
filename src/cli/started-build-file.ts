import { z } from "zod";
import type { StartedBuild } from "../steps/build-step.ts";
import { IssueSchema } from "./issue-schema.ts";
import { JobOutputFile } from "./job-output-file.ts";

export class StartedBuildFile {
  private static readonly BASE_SHAPE = {
    issue: IssueSchema.SCHEMA,
    branch: z.string().min(1),
    startedAt: z.iso.datetime(),
    issueComments: z.array(z.object({ body: z.string(), createdAt: z.string() })),
  };

  private static readonly SCHEMA: z.ZodType<StartedBuild> = z.discriminatedUnion("from", [
    z.object({ ...StartedBuildFile.BASE_SHAPE, from: z.literal("ready") }),
    z.object({
      ...StartedBuildFile.BASE_SHAPE,
      from: z.literal("gate"),
      pullRequest: z.object({ number: z.number().int().positive(), url: z.string().min(1) }),
      gateReport: z.string().min(1),
    }),
  ]);

  private static readonly FILE = new JobOutputFile(StartedBuildFile.SCHEMA, "started Build");

  static async write(startedBuildPath: string, startedBuild: StartedBuild): Promise<void> {
    await StartedBuildFile.FILE.write(startedBuildPath, startedBuild);
  }

  static async read(startedBuildPath: string): Promise<StartedBuild> {
    return StartedBuildFile.FILE.read(startedBuildPath);
  }
}
