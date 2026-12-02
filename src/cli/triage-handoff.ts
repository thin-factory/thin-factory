import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { TriageResultParser, type TriageResult } from "../steps/triage-result.ts";

export class TriageHandoff {
  private static readonly PROPOSALS_FILE = "proposals.json";
  private static readonly MISSING_FILE_CODE = "ENOENT";

  readonly proposalsPath: string;
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
    this.proposalsPath = path.join(directory, TriageHandoff.PROPOSALS_FILE);
  }

  async write(result: TriageResult): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.proposalsPath, JSON.stringify(result));
  }

  async readResult(): Promise<TriageResult> {
    const proposalsText = await this.readProposalsText();
    if (proposalsText === undefined) return TriageHandoff.failed("The agent job handed off no Triage result.");
    const json = TriageHandoff.parseJson(proposalsText);
    if (json === undefined) return TriageHandoff.failed("The handed-off Triage result is not valid JSON.");
    const validation = TriageResultParser.SCHEMA.safeParse(json);
    if (!validation.success) {
      return TriageHandoff.failed(`The handed-off Triage result does not match the schema:\n${z.prettifyError(validation.error)}`);
    }
    return validation.data;
  }

  private async readProposalsText(): Promise<string | undefined> {
    try {
      return await readFile(this.proposalsPath, "utf8");
    } catch (error) {
      const isMissingFile = error instanceof Error && "code" in error && error.code === TriageHandoff.MISSING_FILE_CODE;
      if (isMissingFile) return undefined;
      throw error;
    }
  }

  private static parseJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  private static failed(report: string): TriageResult {
    return { kind: "failed", report };
  }
}
