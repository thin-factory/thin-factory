import type { RunRecord } from "./run-record.ts";

export class GateVerdict {
  static passedFor(records: readonly RunRecord[], headSha: string): boolean {
    const gateRecordsOfHead = records.filter((record) => record.step === "gate" && record.headSha === headSha);
    const latest = gateRecordsOfHead.toSorted((left, right) => Date.parse(left.endedAt) - Date.parse(right.endedAt)).at(-1);
    return latest?.result === "succeeded";
  }
}
