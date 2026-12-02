import path from "node:path";
import { z } from "zod";
import type { HarnessResult } from "../ports/harness.ts";
import { HarnessJsonBlock } from "./harness-json-block.ts";

export type BuildResult =
  | { readonly kind: "pull-request"; readonly branch: string; readonly title: string; readonly briefPath: string }
  | { readonly kind: "too-large"; readonly suggestedSplit: string }
  | { readonly kind: "failed"; readonly report: string };

export class BuildResultParser {
  private static readonly RESULT_NAME = "Build";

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
    const harnessJson = HarnessJsonBlock.readLast(harnessResult.output, BuildResultParser.RESULT_NAME);
    if (!harnessJson.found) return BuildResultParser.failed(harnessJson.problem);
    const validation = BuildResultParser.SCHEMA.safeParse(harnessJson.json);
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
}
