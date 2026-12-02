import { readFile } from "node:fs/promises";

export class PickFile {
  private static readonly MISSING_FILE_ERROR_CODE = "ENOENT";

  static async read(pickFilePath: string): Promise<readonly string[]> {
    try {
      const pickText = await readFile(pickFilePath, "utf8");
      return pickText
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
    } catch (error) {
      if (PickFile.isMissingFile(error)) return [];
      throw error;
    }
  }

  private static isMissingFile(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === PickFile.MISSING_FILE_ERROR_CODE;
  }
}
