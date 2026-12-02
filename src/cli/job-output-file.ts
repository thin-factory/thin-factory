import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";

export class JobOutputFile<TValue> {
  private readonly schema: z.ZodType<TValue>;
  private readonly valueName: string;

  constructor(schema: z.ZodType<TValue>, valueName: string) {
    this.schema = schema;
    this.valueName = valueName;
  }

  async write(filePath: string, value: TValue): Promise<void> {
    await writeFile(filePath, `${JSON.stringify(value)}\n`);
  }

  async read(filePath: string): Promise<TValue> {
    const text = await readFile(filePath, "utf8");
    const validation = this.schema.safeParse(JSON.parse(text));
    if (!validation.success) throw new Error(`Invalid ${this.valueName} at ${filePath}:\n${z.prettifyError(validation.error)}`);
    return validation.data;
  }
}
