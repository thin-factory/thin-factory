import { appendFile, readFile } from "node:fs/promises";
import { z } from "zod";
import { BUILD_STRATEGIES, type ProjectConfig } from "../project-config/project-config.ts";
import {
  STEP_NAMES,
  type ChecksCompletedEvent,
  type DispatchEvent,
  type ThinFactoryEvent,
  type MainMovedEvent,
  type PullRequestClosedEvent,
  type PullRequestCommentEvent,
  type PullRequestMergedEvent,
  type PullRequestOpenedEvent,
  type PullRequestReviewEvent,
  type ScheduleEvent,
  type StepName,
} from "../routing/thin-factory-event.ts";
import type { PullRequestLookup } from "./github-pull-request-lookup.ts";

export interface GithubNativeEvent {
  readonly name: string;
  readonly payload: unknown;
}

export interface GithubActionsRun {
  readonly eventName: string;
  readonly eventPath: string;
  readonly outputPath: string;
  readonly repository: string;
  readonly token: string;
}

export type GithubActionsRunResult =
  | { readonly found: true; readonly run: GithubActionsRun }
  | { readonly found: false; readonly missingVariables: readonly string[] };

export class GithubActionsEntry {
  private static readonly EVENT_NAME_VARIABLE = "GITHUB_EVENT_NAME";

  private static readonly EVENT_PATH_VARIABLE = "GITHUB_EVENT_PATH";

  private static readonly OUTPUT_VARIABLE = "GITHUB_OUTPUT";

  private static readonly REPOSITORY_VARIABLE = "GITHUB_REPOSITORY";

  private static readonly TOKEN_VARIABLE = "GH_TOKEN";

  private static readonly SELECTED_STEPS_OUTPUT = "steps";

  private static readonly SCHEDULE_PAYLOAD_SCHEMA = z.object({ schedule: z.string() });

  private static readonly WORKFLOW_DISPATCH_PAYLOAD_SCHEMA = z.object({
    inputs: z.object({ step: z.enum(STEP_NAMES), issue: z.string().optional(), build_strategy: z.enum(BUILD_STRATEGIES).or(z.literal("").transform(() => undefined)).optional() }),
  });

  private static readonly OPENING_PULL_REQUEST_ACTIONS: readonly string[] = ["opened", "reopened", "synchronize"];

  private static readonly SENDER_SCHEMA = z.object({ login: z.string() });

  private static readonly REPOSITORY_SCHEMA = z.object({ full_name: z.string() });

  private static readonly PULL_REQUEST_HEAD_SCHEMA = z.object({ ref: z.string(), repo: GithubActionsEntry.REPOSITORY_SCHEMA.nullable() });

  private static readonly PULL_REQUEST_PAYLOAD_SCHEMA = z.object({
    action: z.string(),
    pull_request: z.object({
      number: z.number(),
      head: GithubActionsEntry.PULL_REQUEST_HEAD_SCHEMA,
      user: z.object({ login: z.string() }),
      merged: z.boolean().nullable(),
    }),
    repository: GithubActionsEntry.REPOSITORY_SCHEMA,
    sender: GithubActionsEntry.SENDER_SCHEMA,
  });

  private static readonly PULL_REQUEST_REVIEW_PAYLOAD_SCHEMA = z.object({
    action: z.literal("submitted"),
    review: z.object({ state: z.string() }),
    pull_request: z.object({ number: z.number(), head: GithubActionsEntry.PULL_REQUEST_HEAD_SCHEMA }),
    repository: GithubActionsEntry.REPOSITORY_SCHEMA,
    sender: GithubActionsEntry.SENDER_SCHEMA,
  });

  private static readonly ISSUE_COMMENT_PAYLOAD_SCHEMA = z.object({
    action: z.literal("created"),
    issue: z.object({ number: z.number(), pull_request: z.object({}).optional() }),
    repository: GithubActionsEntry.REPOSITORY_SCHEMA,
    sender: GithubActionsEntry.SENDER_SCHEMA,
  });

  private static readonly CANCELLED_CONCLUSION = "cancelled";

  private static readonly WORKFLOW_RUN_PAYLOAD_SCHEMA = z.object({
    action: z.literal("completed"),
    workflow_run: z.object({
      conclusion: z.string(),
      head_repository: GithubActionsEntry.REPOSITORY_SCHEMA.nullable(),
      pull_requests: z.array(z.object({ number: z.number(), head: z.object({ ref: z.string() }) })),
    }),
    repository: GithubActionsEntry.REPOSITORY_SCHEMA,
  });

  private static readonly BRANCH_REF_PREFIX = "refs/heads/";

  private static readonly PUSH_PAYLOAD_SCHEMA = z.object({ ref: z.string(), repository: z.object({ default_branch: z.string() }) });

  private readonly config: ProjectConfig;

  private readonly pullRequestLookup: PullRequestLookup;

  constructor(config: ProjectConfig, pullRequestLookup: PullRequestLookup) {
    this.config = config;
    this.pullRequestLookup = pullRequestLookup;
  }

  static runOf(environment: NodeJS.ProcessEnv): GithubActionsRunResult {
    const eventName = environment[GithubActionsEntry.EVENT_NAME_VARIABLE];
    const eventPath = environment[GithubActionsEntry.EVENT_PATH_VARIABLE];
    const outputPath = environment[GithubActionsEntry.OUTPUT_VARIABLE];
    const repository = environment[GithubActionsEntry.REPOSITORY_VARIABLE];
    const token = environment[GithubActionsEntry.TOKEN_VARIABLE];
    const isEveryVariableSet = eventName !== undefined && eventPath !== undefined && outputPath !== undefined && repository !== undefined && token !== undefined;
    if (isEveryVariableSet) return { found: true, run: { eventName, eventPath, outputPath, repository, token } };
    const missingVariables = [
      GithubActionsEntry.EVENT_NAME_VARIABLE,
      GithubActionsEntry.EVENT_PATH_VARIABLE,
      GithubActionsEntry.OUTPUT_VARIABLE,
      GithubActionsEntry.REPOSITORY_VARIABLE,
      GithubActionsEntry.TOKEN_VARIABLE,
    ].filter((variableName) => environment[variableName] === undefined);
    return { found: false, missingVariables };
  }

  static async readNativeEvent(run: GithubActionsRun): Promise<GithubNativeEvent> {
    const payloadText = await readFile(run.eventPath, "utf8");
    return { name: run.eventName, payload: JSON.parse(payloadText) };
  }

  static async writeSelectedSteps(run: GithubActionsRun, steps: readonly StepName[]): Promise<void> {
    await appendFile(run.outputPath, `${GithubActionsEntry.SELECTED_STEPS_OUTPUT}=${JSON.stringify(steps)}\n`);
  }

  static describeUnconverted(nativeEvent: GithubNativeEvent): string {
    return `event github ${nativeEvent.name} → no route`;
  }

  async toThinFactoryEvent(nativeEvent: GithubNativeEvent): Promise<ThinFactoryEvent | undefined> {
    switch (nativeEvent.name) {
      case "schedule":
        return this.scheduleEventOf(nativeEvent.payload);
      case "workflow_dispatch":
        return GithubActionsEntry.dispatchEventOf(nativeEvent.payload);
      case "pull_request":
        return GithubActionsEntry.pullRequestEventOf(nativeEvent.payload);
      case "pull_request_review":
        return GithubActionsEntry.pullRequestReviewEventOf(nativeEvent.payload);
      case "issue_comment":
        return await this.pullRequestCommentEventOf(nativeEvent.payload);
      case "workflow_run":
        return GithubActionsEntry.checksCompletedEventOf(nativeEvent.payload);
      case "push":
        return GithubActionsEntry.mainMovedEventOf(nativeEvent.payload);
      default:
        return undefined;
    }
  }

  private scheduleEventOf(payload: unknown): ScheduleEvent | undefined {
    const parsed = GithubActionsEntry.SCHEDULE_PAYLOAD_SCHEMA.safeParse(payload);
    if (!parsed.success) return undefined;
    const firedCron = parsed.data.schedule;
    const scheduleName = Object.entries(this.config.schedules).find(([, cron]) => cron === firedCron)?.[0];
    if (scheduleName === undefined) return undefined;
    return { kind: "schedule", schedule: scheduleName };
  }

  private async pullRequestCommentEventOf(payload: unknown): Promise<PullRequestCommentEvent | undefined> {
    const parsed = GithubActionsEntry.ISSUE_COMMENT_PAYLOAD_SCHEMA.safeParse(payload);
    if (!parsed.success) return undefined;
    const { issue, repository, sender } = parsed.data;
    const isPullRequest = issue.pull_request !== undefined;
    if (!isPullRequest) return undefined;
    const pullRequestHead = await this.pullRequestLookup.find(issue.number);
    if (!GithubActionsEntry.isFromRepository(pullRequestHead.repository ?? undefined, repository.full_name)) return undefined;
    return { kind: "pr.comment", pullRequest: { number: issue.number, branch: pullRequestHead.branch }, actor: sender.login };
  }

  private static checksCompletedEventOf(payload: unknown): ChecksCompletedEvent | undefined {
    const parsed = GithubActionsEntry.WORKFLOW_RUN_PAYLOAD_SCHEMA.safeParse(payload);
    if (!parsed.success) return undefined;
    const { workflow_run: workflowRun, repository } = parsed.data;
    const { conclusion, head_repository: headRepository, pull_requests: pullRequests } = workflowRun;
    const [pullRequest] = pullRequests;
    const isCancelled = conclusion === GithubActionsEntry.CANCELLED_CONCLUSION;
    if (isCancelled || pullRequest === undefined) return undefined;
    if (!GithubActionsEntry.isFromRepository(headRepository?.full_name, repository.full_name)) return undefined;
    return { kind: "checks.completed", pullRequest: { number: pullRequest.number, branch: pullRequest.head.ref }, conclusion };
  }

  private static mainMovedEventOf(payload: unknown): MainMovedEvent | undefined {
    const parsed = GithubActionsEntry.PUSH_PAYLOAD_SCHEMA.safeParse(payload);
    if (!parsed.success) return undefined;
    const { ref, repository } = parsed.data;
    const isDefaultBranch = ref === `${GithubActionsEntry.BRANCH_REF_PREFIX}${repository.default_branch}`;
    if (!isDefaultBranch) return undefined;
    return { kind: "main.moved" };
  }

  private static dispatchEventOf(payload: unknown): DispatchEvent | undefined {
    const parsed = GithubActionsEntry.WORKFLOW_DISPATCH_PAYLOAD_SCHEMA.safeParse(payload);
    if (!parsed.success) return undefined;
    const { step, issue, build_strategy: buildStrategy } = parsed.data.inputs;
    const issueFact = issue === undefined || issue.length === 0 ? {} : { issue };
    const buildStrategyFact = buildStrategy === undefined ? {} : { buildStrategy };
    return { kind: "dispatch", step, ...issueFact, ...buildStrategyFact };
  }

  private static pullRequestEventOf(payload: unknown): PullRequestOpenedEvent | PullRequestClosedEvent | PullRequestMergedEvent | undefined {
    const parsed = GithubActionsEntry.PULL_REQUEST_PAYLOAD_SCHEMA.safeParse(payload);
    if (!parsed.success) return undefined;
    const { action, pull_request: pullRequest, repository, sender } = parsed.data;
    if (!GithubActionsEntry.isFromRepository(pullRequest.head.repo?.full_name, repository.full_name)) return undefined;
    const branch = pullRequest.head.ref;
    const author = pullRequest.user.login;
    if (GithubActionsEntry.OPENING_PULL_REQUEST_ACTIONS.includes(action)) {
      return { kind: "pr.opened", pullRequest: { number: pullRequest.number, branch, author }, actor: sender.login };
    }
    if (action !== "closed") return undefined;
    const { number } = pullRequest;
    if (pullRequest.merged === true) return { kind: "pr.merged", pullRequest: { number, branch, author } };
    return { kind: "pr.closed", pullRequest: { number, branch }, actor: sender.login };
  }

  private static isFromRepository(headRepositoryName: string | undefined, repositoryName: string): boolean {
    return headRepositoryName === repositoryName;
  }

  private static pullRequestReviewEventOf(payload: unknown): PullRequestReviewEvent | undefined {
    const parsed = GithubActionsEntry.PULL_REQUEST_REVIEW_PAYLOAD_SCHEMA.safeParse(payload);
    if (!parsed.success) return undefined;
    const { review, pull_request: pullRequest, repository, sender } = parsed.data;
    if (!GithubActionsEntry.isFromRepository(pullRequest.head.repo?.full_name, repository.full_name)) return undefined;
    return { kind: "pr.review", pullRequest: { number: pullRequest.number, branch: pullRequest.head.ref }, actor: sender.login, state: review.state };
  }
}
