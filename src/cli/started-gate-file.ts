import { z } from "zod";
import type { StartedGate } from "../steps/gate-step.ts";
import { IssueSchema } from "./issue-schema.ts";
import { JobOutputFile } from "./job-output-file.ts";

export class StartedGateFile {
  private static readonly SCHEMA: z.ZodType<StartedGate> = z.object({
    issue: IssueSchema.SCHEMA,
    pullRequestNumber: z.int().positive(),
    headSha: z.string().min(1),
    pullRequestBody: z.string(),
    startedAt: z.iso.datetime(),
  });

  private static readonly FILE = new JobOutputFile(StartedGateFile.SCHEMA, "started Gate");

  static async write(startedGatePath: string, startedGate: StartedGate): Promise<void> {
    await StartedGateFile.FILE.write(startedGatePath, startedGate);
  }

  static async read(startedGatePath: string): Promise<StartedGate> {
    return StartedGateFile.FILE.read(startedGatePath);
  }
}
