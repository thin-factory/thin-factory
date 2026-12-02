import { z } from "zod";
import type { TriageInput } from "../steps/triage-step.ts";
import { IssueSchema } from "./issue-schema.ts";
import { JobOutputFile } from "./job-output-file.ts";

export class TriageInputFile {
  private static readonly SCHEMA: z.ZodType<TriageInput> = z.object({
    issues: z.array(IssueSchema.SCHEMA),
    priorities: z.array(z.string()),
    guidance: z.string().exactOptional(),
  });

  private static readonly FILE = new JobOutputFile(TriageInputFile.SCHEMA, "Triage input");

  static async write(inputPath: string, input: TriageInput): Promise<void> {
    await TriageInputFile.FILE.write(inputPath, input);
  }

  static async read(inputPath: string): Promise<TriageInput> {
    return TriageInputFile.FILE.read(inputPath);
  }
}
