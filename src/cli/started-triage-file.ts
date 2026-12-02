import { z } from "zod";
import type { StartedTriage } from "../steps/triage-step.ts";
import { JobOutputFile } from "./job-output-file.ts";

export class StartedTriageFile {
  private static readonly SCHEMA: z.ZodType<StartedTriage> = z.object({
    issueIds: z.array(z.string().min(1)),
    startedAt: z.iso.datetime(),
  });

  private static readonly FILE = new JobOutputFile(StartedTriageFile.SCHEMA, "started Triage");

  static async write(startedTriagePath: string, startedTriage: StartedTriage): Promise<void> {
    await StartedTriageFile.FILE.write(startedTriagePath, startedTriage);
  }

  static async read(startedTriagePath: string): Promise<StartedTriage> {
    return StartedTriageFile.FILE.read(startedTriagePath);
  }
}
