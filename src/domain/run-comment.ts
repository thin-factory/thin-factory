import type { RunRecord } from "./run-record.ts";

export class RunComment {
  private static readonly MARKER_PREFIX = "<!-- factory-run ";
  private static readonly MARKER_SUFFIX = " -->";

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

  private static marker(record: RunRecord): string {
    const markerSafeJson = JSON.stringify(record).replaceAll(">", "\\u003e");
    return `${RunComment.MARKER_PREFIX}${markerSafeJson}${RunComment.MARKER_SUFFIX}`;
  }
}
