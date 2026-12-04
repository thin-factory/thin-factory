export interface TrackerStatusCounter {
  countIssuesIn(status: string): Promise<number>;
  countMovesIntoSince(status: string, since: Date): Promise<number>;
}
