import { z } from "zod";
import type { GateRoundReader } from "../gate-round-reader.ts";
import type { GithubGuardClient } from "./github-guard-client.ts";

export class GithubGateRoundReader implements GateRoundReader {
  static readonly GATE_STATUS_CONTEXT = "thin-factory/gate";

  private static readonly FAILED_STATE = "failure";

  private static readonly PAGE_SIZE = 100;

  private static readonly COMMITS_SCHEMA = z.array(z.object({ sha: z.string() }));

  private static readonly STATUSES_SCHEMA = z.array(z.object({ context: z.string(), state: z.string() }));

  private readonly client: GithubGuardClient;

  constructor(client: GithubGuardClient) {
    this.client = client;
  }

  async countFailedRounds(pullRequestNumber: number): Promise<number> {
    const commitShas = await this.commitShasOf(pullRequestNumber);
    const failedPerCommit = await Promise.all(commitShas.map((sha) => this.isGateFailedOn(sha)));
    return failedPerCommit.filter(Boolean).length;
  }

  private async commitShasOf(pullRequestNumber: number): Promise<string[]> {
    const commitShas: string[] = [];
    for (let page = 1; ; page += 1) {
      const commitsPath = `/pulls/${String(pullRequestNumber)}/commits?per_page=${String(GithubGateRoundReader.PAGE_SIZE)}&page=${String(page)}`;
      const commits = await this.client.get(commitsPath, GithubGateRoundReader.COMMITS_SCHEMA);
      commitShas.push(...commits.map((commit) => commit.sha));
      if (commits.length < GithubGateRoundReader.PAGE_SIZE) return commitShas;
    }
  }

  private async isGateFailedOn(sha: string): Promise<boolean> {
    const statusesPath = `/commits/${sha}/statuses?per_page=${String(GithubGateRoundReader.PAGE_SIZE)}`;
    const statuses = await this.client.get(statusesPath, GithubGateRoundReader.STATUSES_SCHEMA);
    return statuses.some(
      (status) => status.context === GithubGateRoundReader.GATE_STATUS_CONTEXT && status.state === GithubGateRoundReader.FAILED_STATE,
    );
  }
}
