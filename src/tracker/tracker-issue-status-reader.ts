export interface TrackerIssueStatusReader {
  statusOf(identifier: string): Promise<string>;
}
