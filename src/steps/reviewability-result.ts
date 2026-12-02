import { z } from "zod";
import type { HarnessResult } from "../ports/harness.ts";
import { HarnessJsonBlock } from "./harness-json-block.ts";

export type ReviewabilityResult = { readonly verdict: "pass" } | { readonly verdict: "fail"; readonly report: string };

export class ReviewabilityResultParser {
  private static readonly SCHEMA: z.ZodType<ReviewabilityResult> = z.discriminatedUnion("verdict", [
    z.object({ verdict: z.literal("pass") }),
    z.object({ verdict: z.literal("fail"), report: z.string().min(1) }),
  ]);

  private static readonly RESULT_NAME = "Reviewability Check";

  static parse(harnessResult: HarnessResult): ReviewabilityResult {
    if (!harnessResult.succeeded) return ReviewabilityResultParser.failed(`The Harness did not succeed:\n\n${harnessResult.output}`);
    const harnessJson = HarnessJsonBlock.readLast(harnessResult.output, ReviewabilityResultParser.RESULT_NAME);
    if (!harnessJson.found) return ReviewabilityResultParser.failed(harnessJson.problem);
    const validation = ReviewabilityResultParser.SCHEMA.safeParse(harnessJson.json);
    if (!validation.success) {
      return ReviewabilityResultParser.failed(`The Reviewability Check result does not match the schema: ${validation.error.message}`);
    }
    return validation.data;
  }

  private static failed(report: string): ReviewabilityResult {
    return { verdict: "fail", report };
  }
}
