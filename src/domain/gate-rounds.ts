import type { RunRecord } from "./run-record.ts";

export const MAX_GATE_ROUNDS = 3;

export class GateRounds {
  static exhausted(records: readonly RunRecord[]): boolean {
    return GateRounds.failedRounds(records).length >= MAX_GATE_ROUNDS;
  }

  static failedRounds(records: readonly RunRecord[]): RunRecord[] {
    const chronological = records.toSorted((left, right) => GateRounds.endTime(left) - GateRounds.endTime(right));
    const latestFreshBuildIndex = chronological.findLastIndex((record) => record.step === "build" && record.from === "ready");
    return GateRounds.firstFailurePerBuildCycle(chronological.slice(latestFreshBuildIndex + 1));
  }

  private static firstFailurePerBuildCycle(chronological: readonly RunRecord[]): RunRecord[] {
    const rounds: RunRecord[] = [];
    let cycleHasFailed = false;
    for (const record of chronological) {
      if (record.step === "build") {
        cycleHasFailed = false;
        continue;
      }
      const isFirstGateFailureOfCycle = record.step === "gate" && record.result === "failed" && !cycleHasFailed;
      if (!isFirstGateFailureOfCycle) continue;
      rounds.push(record);
      cycleHasFailed = true;
    }
    return rounds;
  }

  private static endTime(record: RunRecord): number {
    return Date.parse(record.endedAt);
  }
}
