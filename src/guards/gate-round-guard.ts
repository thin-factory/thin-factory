export type GateRoundMode = "normal" | "final" | "exhausted";

export interface GateRoundAssessment {
  readonly round: number;
  readonly maxGateRounds: number;
  readonly mode: GateRoundMode;
}

export class GateRoundGuard {
  static assess(failedRounds: number, maxGateRounds: number): GateRoundAssessment {
    const round = failedRounds + 1;
    return { round, maxGateRounds, mode: GateRoundGuard.modeOf(round, maxGateRounds) };
  }

  private static modeOf(round: number, maxGateRounds: number): GateRoundMode {
    if (round > maxGateRounds) return "exhausted";
    if (round === maxGateRounds) return "final";
    return "normal";
  }
}
