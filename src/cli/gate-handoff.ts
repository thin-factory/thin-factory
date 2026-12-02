import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ReviewabilityResultParser, type ReviewabilityResult } from "../steps/reviewability-result.ts";

export class GateHandoff {
  private static readonly RESULT_FILE = "reviewability.json";
  private static readonly MISSING_FILE_CODE = "ENOENT";

  readonly resultPath: string;
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
    this.resultPath = path.join(directory, GateHandoff.RESULT_FILE);
  }

  async write(result: ReviewabilityResult): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.resultPath, JSON.stringify(result));
  }

  async readResult(): Promise<ReviewabilityResult> {
    const resultText = await this.readResultText();
    if (resultText === undefined) return GateHandoff.failed("The agent job handed off no Reviewability result.");
    const json = GateHandoff.parseJson(resultText);
    if (json === undefined) return GateHandoff.failed("The handed-off Reviewability result is not valid JSON.");
    const validation = ReviewabilityResultParser.SCHEMA.safeParse(json);
    if (!validation.success) {
      return GateHandoff.failed(`The handed-off Reviewability result does not match the schema:\n${z.prettifyError(validation.error)}`);
    }
    return validation.data;
  }

  private async readResultText(): Promise<string | undefined> {
    try {
      return await readFile(this.resultPath, "utf8");
    } catch (error) {
      const isMissingFile = error instanceof Error && "code" in error && error.code === GateHandoff.MISSING_FILE_CODE;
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

  private static failed(report: string): ReviewabilityResult {
    return { verdict: "fail", report };
  }
}
