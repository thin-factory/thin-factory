import { z } from "zod";
import type { PullRequestStatusLineWriter } from "../pull-request-status-line-writer.ts";
import type { GithubGuardClient } from "./github-guard-client.ts";

export class GithubStatusLineWriter implements PullRequestStatusLineWriter {
  private static readonly COMMENT_SCHEMA = z.object({ id: z.number() });

  private readonly client: GithubGuardClient;

  constructor(client: GithubGuardClient) {
    this.client = client;
  }

  async write(pullRequestNumber: number, text: string): Promise<void> {
    await this.client.post(`/issues/${String(pullRequestNumber)}/comments`, { body: text }, GithubStatusLineWriter.COMMENT_SCHEMA);
  }
}
