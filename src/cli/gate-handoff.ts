import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ReviewabilityResultParser, type ReviewabilityResult } from "../steps/reviewability-result.ts";

export class GateHandoff {
  private static readonly RESULT_FILE = "reviewability.json";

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
    return ReviewabilityResultParser.SCHEMA.parse(JSON.parse(await readFile(this.resultPath, "utf8")));
  }
}
