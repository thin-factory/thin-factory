import { z } from "zod";
import { BUILD_ORIGINS, RUN_RESULTS, STEP_NAMES, type RunRecord } from "./run-record.ts";

export class RunComment {
  static readonly MARKER_PREFIX = "<!-- factory-run ";
  private static readonly MARKER_SUFFIX = " -->";
  private static readonly NOT_FOUND = -1;

  private static readonly RECORD_SCHEMA = z.object({
    step: z.enum(STEP_NAMES),
    result: z.enum(RUN_RESULTS),
    startedAt: z.string(),
    endedAt: z.string(),
    runLink: z.string().exactOptional(),
    from: z.enum(BUILD_ORIGINS).exactOptional(),
    headSha: z.string().exactOptional(),
    report: z.string().exactOptional(),
  });

  static format(record: RunRecord, detail?: string): string {
    const runLinkLine = record.runLink === undefined ? [] : [`- Run: ${record.runLink}`];
    const detailParagraph = detail === undefined ? [] : ["", detail];
    return [
      `Factory ${record.step} ${record.result}.`,
      "",
      `- Started: ${record.startedAt}`,
      `- Ended: ${record.endedAt}`,
      ...runLinkLine,
      ...detailParagraph,
      "",
      RunComment.marker(record),
    ].join("\n");
  }

  static parse(body: string): RunRecord | undefined {
    const markerJson = RunComment.markerJson(body);
    if (markerJson === undefined) return undefined;
    const validation = RunComment.RECORD_SCHEMA.safeParse(RunComment.parseJson(markerJson));
    return validation.success ? validation.data : undefined;
  }

  private static markerJson(body: string): string | undefined {
    const markerStart = body.lastIndexOf(RunComment.MARKER_PREFIX);
    if (markerStart === RunComment.NOT_FOUND) return undefined;
    const jsonStart = markerStart + RunComment.MARKER_PREFIX.length;
    const jsonEnd = body.indexOf(RunComment.MARKER_SUFFIX, jsonStart);
    if (jsonEnd === RunComment.NOT_FOUND) return undefined;
    return body.slice(jsonStart, jsonEnd);
  }

  private static parseJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  private static marker(record: RunRecord): string {
    const markerSafeJson = JSON.stringify(record).replaceAll(">", "\\u003e");
    return `${RunComment.MARKER_PREFIX}${markerSafeJson}${RunComment.MARKER_SUFFIX}`;
  }
}
