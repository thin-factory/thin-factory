import { z } from "zod";
import type { HarnessResult } from "../ports/harness.ts";

export type BuildResult = {
  readonly kind: "pull-request";
  readonly branch: string;
  readonly title: string;
  readonly briefPath: string;
};

export class BuildResultParser {
  private static readonly JSON_BLOCK_PATTERN = /```json[^\n]*\n([\s\S]*?)```/g;

  private static readonly SCHEMA = z.object({
    kind: z.literal("pull-request"),
    branch: z.string().min(1),
    title: z.string().min(1),
    briefPath: z.string().min(1),
  });

  static parse(harnessResult: HarnessResult): BuildResult {
    const jsonBlock = BuildResultParser.lastJsonBlock(harnessResult.output);
    if (jsonBlock === undefined) throw new Error("The Build output has no json block");
    return BuildResultParser.SCHEMA.parse(JSON.parse(jsonBlock));
  }

  private static lastJsonBlock(output: string): string | undefined {
    const blocks = [...output.matchAll(BuildResultParser.JSON_BLOCK_PATTERN)];
    return blocks.at(-1)?.[1];
  }
}
