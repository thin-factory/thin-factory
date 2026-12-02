import { readdir } from "node:fs/promises";
import path from "node:path";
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

  private static readonly KIT_FILE_EXTENSION = ".md";

  private static readonly SHARED_KIT_DIRECTORY = "kits/shared";

  static async compose(step: StepName, sources: KitPromptSources, facts: KitPromptFacts): Promise<string> {
    const kitFiles = await KitPrompt.kitFiles(step, sources);
    const sections = [
      KitPrompt.readingSection(step, kitFiles),
      KitPrompt.eventSection(facts.event),
      KitPrompt.statusLinesSection(facts.statusLines),
    ];
    return `${sections.join(KitPrompt.SECTION_SEPARATOR)}\n`;
  }

  private static async kitFiles(step: StepName, sources: KitPromptSources): Promise<string[]> {
    const factoryFiles = await Promise.all(
      [KitPrompt.SHARED_KIT_DIRECTORY, `kits/${step}`, `providers/${sources.trackerProvider}`].map((kitDirectory) =>
        KitPrompt.markdownFilesIn(path.join(sources.factoryDirectory, kitDirectory)),
      ),
    );
    const projectFiles = ["AGENTS.md", ".factory/project.md", `.factory/steps/${step}.md`].map((projectFile) =>
      path.join(sources.projectDirectory, projectFile),
    );
    return [...factoryFiles.flat(), ...projectFiles];
  }

  private static async markdownFilesIn(directory: string): Promise<string[]> {
    const fileNames = await readdir(directory);
    return fileNames
      .filter((fileName) => fileName.endsWith(KitPrompt.KIT_FILE_EXTENSION))
      .sort()
      .map((fileName) => path.join(directory, fileName));
  }

  private static readingSection(step: StepName, kitFiles: readonly string[]): string {
    const fileLines = kitFiles.map((kitFile, index) => `${String(index + 1)}. ${kitFile}`);
    return [
      `You are the Factory's ${step} Step agent. Read these files in order before you act. A later file wins over an earlier one on conflict:`,
      "",
      ...fileLines,
    ].join("\n");
  }

  private static eventSection(event: FactoryEvent): string {
    const fieldLines = Object.entries(event).map(([fieldName, fieldValue]: [string, unknown]) => `- ${fieldName}: ${String(fieldValue)}`);
    return ["Factory Event:", ...fieldLines].join("\n");
  }

  private static statusLinesSection(statusLines: boolean): string {
    return `Status Lines: ${statusLines ? "on" : "off"}`;
  }
}
