import { z } from "zod";
import type { ProjectConfig } from "../project-config/project-config.ts";
import type { FactoryEvent, ScheduleEvent } from "../routing/factory-event.ts";

export interface GithubNativeEvent {
  readonly name: string;
  readonly payload: unknown;
}

export class GithubActionsEntry {
  private static readonly SCHEDULE_PAYLOAD_SCHEMA = z.object({ schedule: z.string() });

  private readonly config: ProjectConfig;

  constructor(config: ProjectConfig) {
    this.config = config;
  }

  toFactoryEvent(nativeEvent: GithubNativeEvent): FactoryEvent | undefined {
    switch (nativeEvent.name) {
      case "schedule":
        return this.scheduleEventOf(nativeEvent.payload);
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
}
