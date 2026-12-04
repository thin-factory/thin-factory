import type { BuildStrategy } from "../project-config/project-config.ts";

export const STEP_NAMES = ["triage", "build", "fix", "gate", "owner-decision"] as const;

export type StepName = (typeof STEP_NAMES)[number];

export type BuildStepName = Extract<StepName, "build" | "fix">;

export const THIN_FACTORY_EVENT_KINDS = [
  "schedule",
  "dispatch",
  "pr.opened",
  "pr.review",
  "pr.comment",
  "pr.closed",
  "pr.merged",
  "checks.completed",
  "main.moved",
] as const;

export type ThinFactoryEventKind = (typeof THIN_FACTORY_EVENT_KINDS)[number];

export interface ScheduleEvent {
  readonly kind: "schedule";
  readonly schedule: string;
}

export interface DispatchEvent {
  readonly kind: "dispatch";
  readonly step: StepName;
  readonly issue?: string;
  readonly pullRequestNumber?: number;
  readonly buildStrategy?: BuildStrategy;
}

export interface PullRequestFacts {
  readonly branch: string;
}

export interface NumberedPullRequestFacts extends PullRequestFacts {
  readonly number: number;
}

export interface AuthoredPullRequestFacts extends PullRequestFacts {
  readonly author: string;
}

export interface OpenedPullRequestFacts extends NumberedPullRequestFacts, AuthoredPullRequestFacts {}

export interface MergedPullRequestFacts extends NumberedPullRequestFacts, AuthoredPullRequestFacts {}

export interface PullRequestOpenedEvent {
  readonly kind: "pr.opened";
  readonly pullRequest: OpenedPullRequestFacts;
  readonly actor: string;
}

export interface PullRequestReviewEvent {
  readonly kind: "pr.review";
  readonly pullRequest: NumberedPullRequestFacts;
  readonly actor: string;
  readonly state: string;
}

export interface PullRequestCommentEvent {
  readonly kind: "pr.comment";
  readonly pullRequest: NumberedPullRequestFacts;
  readonly actor: string;
}

export interface PullRequestClosedEvent {
  readonly kind: "pr.closed";
  readonly pullRequest: NumberedPullRequestFacts;
  readonly actor: string;
}

export interface PullRequestMergedEvent {
  readonly kind: "pr.merged";
  readonly pullRequest: MergedPullRequestFacts;
}

export interface ChecksCompletedEvent {
  readonly kind: "checks.completed";
  readonly pullRequest: NumberedPullRequestFacts;
  readonly conclusion: string;
}

export interface MainMovedEvent {
  readonly kind: "main.moved";
}

export type ThinFactoryEvent =
  | ScheduleEvent
  | DispatchEvent
  | PullRequestOpenedEvent
  | PullRequestReviewEvent
  | PullRequestCommentEvent
  | PullRequestClosedEvent
  | PullRequestMergedEvent
  | ChecksCompletedEvent
  | MainMovedEvent;
