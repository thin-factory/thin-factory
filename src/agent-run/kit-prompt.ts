import type { FactoryEvent, StepName } from "../routing/factory-event.ts";

export interface KitPromptSources {
  readonly factoryDirectory: string;
  readonly projectDirectory: string;
  readonly trackerProvider: string;
}

export interface KitPromptFacts {
  readonly event: FactoryEvent;
  readonly statusLines: boolean;
}

export class KitPrompt {
  private static readonly SECTION_SEPARATOR = "\n\n";

  static compose(_step: StepName, _sources: KitPromptSources, facts: KitPromptFacts): Promise<string> {
    const sections = [KitPrompt.eventSection(facts.event), KitPrompt.statusLinesSection(facts.statusLines)];
    return Promise.resolve(`${sections.join(KitPrompt.SECTION_SEPARATOR)}\n`);
  }

  private static eventSection(event: FactoryEvent): string {
    const fieldLines = Object.entries(event).map(([fieldName, fieldValue]: [string, unknown]) => `- ${fieldName}: ${String(fieldValue)}`);
    return ["Factory Event:", ...fieldLines].join("\n");
  }

  private static statusLinesSection(statusLines: boolean): string {
    return `Status Lines: ${statusLines ? "on" : "off"}`;
  }
}
