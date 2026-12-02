import type { FactoryEvent, FactoryEventKind, StepName } from "../routing/factory-event.ts";

export interface LocalEventOptions {
  readonly schedule?: string;
  readonly step?: StepName;
  readonly branch?: string;
  readonly author?: string;
  readonly actor?: string;
  readonly state?: string;
  readonly conclusion?: string;
}

export type LocalEventResult =
  | { readonly built: true; readonly event: FactoryEvent }
  | { readonly built: false; readonly missingOptions: readonly string[] };

type TextOptionName = Exclude<keyof LocalEventOptions, "step">;

export class LocalEntry {
  private static readonly MISSING_TEXT = "";

  private static readonly MISSING_STEP: StepName = "triage";

  private readonly options: LocalEventOptions;

  private readonly missingOptions: string[] = [];

  private constructor(options: LocalEventOptions) {
    this.options = options;
  }

  static eventOf(kind: FactoryEventKind, options: LocalEventOptions): LocalEventResult {
    const entry = new LocalEntry(options);
    const event = entry.eventOf(kind);
    if (entry.missingOptions.length > 0) return { built: false, missingOptions: entry.missingOptions };
    return { built: true, event };
  }

  private eventOf(kind: FactoryEventKind): FactoryEvent {
    switch (kind) {
      case "schedule":
        return { kind, schedule: this.required("schedule") };
      case "dispatch":
        return { kind, step: this.requiredStep() };
      case "pr.opened":
        return { kind, pullRequest: { branch: this.required("branch"), author: this.required("author") }, actor: this.required("actor") };
      case "pr.review":
        return { kind, pullRequest: { branch: this.required("branch") }, actor: this.required("actor"), state: this.required("state") };
      case "pr.comment":
      case "pr.closed":
        return { kind, pullRequest: { branch: this.required("branch") }, actor: this.required("actor") };
      case "pr.merged":
        return { kind, pullRequest: { branch: this.required("branch"), author: this.required("author") } };
      case "checks.completed":
        return { kind, pullRequest: { branch: this.required("branch") }, conclusion: this.required("conclusion") };
      case "main.moved":
        return { kind };
    }
  }

  private required(optionName: TextOptionName): string {
    const value = this.options[optionName];
    if (value !== undefined) return value;
    this.missingOptions.push(`--${optionName}`);
    return LocalEntry.MISSING_TEXT;
  }

  private requiredStep(): StepName {
    if (this.options.step !== undefined) return this.options.step;
    this.missingOptions.push("--step");
    return LocalEntry.MISSING_STEP;
  }
}
