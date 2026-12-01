import path from "node:path";
import { z } from "zod";
import type { HarnessResult } from "../ports/harness.ts";

export type BuildResult =
  | { readonly kind: "pull-request"; readonly branch: string; readonly title: string; readonly briefPath: string }
  | { readonly kind: "too-large"; readonly suggestedSplit: string }
  | { readonly kind: "failed"; readonly report: string };

export class BuildResultParser {
  private static readonly JSON_BLOCK_PATTERN = /```json[^\n]*\n([\s\S]*?)```/g;

  private static readonly PARENT_DIRECTORY = "..";

  private static readonly SCHEMA = z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("pull-request"),
      branch: z.string().min(1),
      title: z.string().min(1),
      briefPath: z
        .string()
        .min(1)
        .refine((briefPath) => BuildResultParser.isInsideRepository(briefPath), {
          error: "briefPath must be a relative path inside the repository",
        }),
    }),
    z.object({ kind: z.literal("too-large"), suggestedSplit: z.string().min(1) }),
    z.object({ kind: z.literal("failed"), report: z.string().min(1) }),
  ]);

  static parse(harnessResult: HarnessResult): BuildResult {
    if (!harnessResult.succeeded) return BuildResultParser.failed(`The Harness did not succeed:\n\n${harnessResult.output}`);
    const jsonBlock = BuildResultParser.lastJsonBlock(harnessResult.output);
    if (jsonBlock === undefined) return BuildResultParser.failed("The Build output has no json block.");
    const json = BuildResultParser.parseJson(jsonBlock);
    if (json === undefined) return BuildResultParser.failed(`The Build result is not valid JSON:\n\n${jsonBlock}`);
    const validation = BuildResultParser.SCHEMA.safeParse(json);
    if (!validation.success) {
      return BuildResultParser.failed(`The Build result does not match the schema: ${validation.error.message}`);
    }
    return validation.data;
  }

  private static isInsideRepository(briefPath: string): boolean {
    const leavesRepository = path.normalize(briefPath).split(path.sep)[0] === BuildResultParser.PARENT_DIRECTORY;
    return !path.isAbsolute(briefPath) && !leavesRepository;
  }

  private static failed(report: string): BuildResult {
    return { kind: "failed", report };
  }

  private static parseJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  private static lastJsonBlock(output: string): string | undefined {
    const blocks = [...output.matchAll(BuildResultParser.JSON_BLOCK_PATTERN)];
    return blocks.at(-1)?.[1];
  }
}
