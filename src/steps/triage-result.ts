import { z } from "zod";
import { ISSUE_PRIORITIES } from "../domain/issue.ts";
import type { TriageProposal } from "../domain/triage-proposal.ts";
import type { HarnessResult } from "../ports/harness.ts";
import { HarnessJsonBlock } from "./harness-json-block.ts";

export type TriageResult =
  | { readonly kind: "proposals"; readonly proposals: readonly TriageProposal[] }
  | { readonly kind: "failed"; readonly report: string };

export class TriageResultParser {
  private static readonly RESULT_NAME = "Triage";

  private static readonly PROPOSALS_SCHEMA: z.ZodType<TriageProposal[]> = z.array(
    z.object({
      issueId: z.string().min(1),
      fieldWrites: z
        .object({
          title: z.string().min(1).exactOptional(),
          description: z.string().min(1).exactOptional(),
          priority: z.enum(ISSUE_PRIORITIES).exactOptional(),
        })
        .default({}),
      labels: z.array(z.string().min(1)).default([]),
      rank: z.number().exactOptional(),
      ready: z.boolean(),
      suggestion: z.string().min(1).exactOptional(),
    }),
  );

  static readonly SCHEMA: z.ZodType<TriageResult> = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("proposals"), proposals: TriageResultParser.PROPOSALS_SCHEMA }),
    z.object({ kind: z.literal("failed"), report: z.string().min(1) }),
  ]);

  static parse(harnessResult: HarnessResult): TriageResult {
    if (!harnessResult.succeeded) return TriageResultParser.failed(`The Harness did not succeed:\n\n${harnessResult.output}`);
    const harnessJson = HarnessJsonBlock.readLast(harnessResult.output, TriageResultParser.RESULT_NAME);
    if (!harnessJson.found) return TriageResultParser.failed(harnessJson.problem);
    const validation = TriageResultParser.PROPOSALS_SCHEMA.safeParse(harnessJson.json);
    if (!validation.success) return TriageResultParser.failed(`The Triage result does not match the schema: ${validation.error.message}`);
    return { kind: "proposals", proposals: validation.data };
  }

  private static failed(report: string): TriageResult {
    return { kind: "failed", report };
  }
}
