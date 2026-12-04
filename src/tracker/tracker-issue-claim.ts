export interface TrackerIssueClaim {
  moveTo(issueId: string, status: string): Promise<void>;
}
