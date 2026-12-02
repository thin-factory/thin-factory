export const STEP_NAMES = ["triage", "build", "gate", "owner-decision"] as const;

export type StepName = (typeof STEP_NAMES)[number];

export const FACTORY_EVENT_KINDS = [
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

export type FactoryEventKind = (typeof FACTORY_EVENT_KINDS)[number];

export interface ScheduleEvent {
  readonly kind: "schedule";
  readonly schedule: string;
}

export interface DispatchEvent {
  readonly kind: "dispatch";
  readonly step: StepName;
}

export type FactoryEvent = ScheduleEvent | DispatchEvent;
