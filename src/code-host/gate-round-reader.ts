export interface GateRoundReader {
  countFailedRounds(pullRequestNumber: number): Promise<number>;
}
