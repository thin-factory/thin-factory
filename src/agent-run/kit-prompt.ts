import { access, readdir } from "node:fs/promises";
import path from "node:path";
import type { GateRoundAssessment } from "../guards/gate-round-guard.ts";
import type { TrackerConfig } from "../project-config/project-config.ts";
import type { ThinFactoryEvent, StepName } from "../routing/thin-factory-event.ts";

export interface KitPromptSources {
  readonly thinFactoryDirectory: string;
  readonly projectDirectory: string;
  readonly trackerProvider: TrackerConfig["provider"] | undefined;
  readonly codeHostProvider: string;
}

export type BuildCall = { readonly section: "pick"; readonly pickStatus: string } | { readonly section: "build"; readonly issue: string };

export interface StepCallFacts {
  readonly buildCall?: BuildCall;
  readonly gateRound?: GateRoundAssessment;
  readonly checkedHead?: string;
}

export interface KitPromptFacts extends StepCallFacts {
  readonly event: ThinFactoryEvent;
  readonly statusLines: boolean;
}

export class KitPrompt {
  private static readonly SECTION_SEPARATOR = "\n\n";

  private static readonly KIT_FILE_EXTENSION = ".md";

  private static readonly SHARED_KIT_DIRECTORY = "kits/shared";

  private static readonly KIT_STEP_OF: Readonly<Partial<Record<StepName, StepName>>> = { fix: "build" };

  static async compose(step: StepName, sources: KitPromptSources, facts: KitPromptFacts): Promise<string> {
    const kitFiles = await KitPrompt.kitFiles(step, sources);
    const sections = [
      KitPrompt.readingSection(step, kitFiles),
      KitPrompt.thinFactoryDirectorySection(sources.thinFactoryDirectory),
      KitPrompt.eventSection(facts.event),
      ...KitPrompt.buildCallSections(facts.buildCall),
      ...KitPrompt.gateRoundSections(facts.gateRound),
      ...KitPrompt.checkedHeadSections(facts.checkedHead),
      KitPrompt.statusLinesSection(facts.statusLines),
    ];
    return `${sections.join(KitPrompt.SECTION_SEPARATOR)}\n`;
  }

  private static async kitFiles(step: StepName, sources: KitPromptSources): Promise<string[]> {
    const kitStep = KitPrompt.KIT_STEP_OF[step] ?? step;
    const trackerDirectories = sources.trackerProvider === undefined ? [] : [`providers/tracker/${sources.trackerProvider}`];
    const thinFactoryFiles = await Promise.all(
      [KitPrompt.SHARED_KIT_DIRECTORY, `kits/${kitStep}`, ...trackerDirectories, `providers/code-host/${sources.codeHostProvider}`].map((kitDirectory) =>
        KitPrompt.markdownFilesIn(path.join(sources.thinFactoryDirectory, kitDirectory)),
      ),
    );
    const projectFiles = ["AGENTS.md", ".thin-factory/project.md", `.thin-factory/steps/${kitStep}.md`].map((projectFile) =>
      path.join(sources.projectDirectory, projectFile),
    );
    const existingProjectFiles = await KitPrompt.existingFiles(projectFiles);
    return [...thinFactoryFiles.flat(), ...existingProjectFiles];
  }

  private static async existingFiles(filePaths: readonly string[]): Promise<string[]> {
    const fileExists = await Promise.all(filePaths.map((filePath) => KitPrompt.exists(filePath)));
    return filePaths.filter((_filePath, index) => fileExists[index]);
  }

  private static async exists(filePath: string): Promise<boolean> {
    try {
      await access(filePath);
      return true;
    } catch {
      return false;
    }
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
      `You are the Thin Factory's ${step} Step agent. Read these files in order before you act. A later file wins over an earlier one on conflict:`,
      "",
      ...fileLines,
    ].join("\n");
  }

  private static thinFactoryDirectorySection(thinFactoryDirectory: string): string {
    return `Kit paths such as kits/… and providers/… are relative to the Thin Factory directory: ${thinFactoryDirectory}`;
  }

  private static eventSection(event: ThinFactoryEvent): string {
    const fieldLines = Object.entries(event).flatMap(([fieldName, fieldValue]: [string, unknown]) => KitPrompt.factLinesOf(fieldName, fieldValue));
    return ["Thin Factory Event:", ...fieldLines].join("\n");
  }

  private static factLinesOf(factName: string, factValue: unknown): string[] {
    if (typeof factValue === "object" && factValue !== null) {
      return Object.entries(factValue).flatMap(([nestedName, nestedValue]: [string, unknown]) => KitPrompt.factLinesOf(`${factName}.${nestedName}`, nestedValue));
    }
    return [`- ${factName}: ${String(factValue)}`];
  }

  private static buildCallSections(buildCall: BuildCall | undefined): string[] {
    if (buildCall === undefined) return [];
    if (buildCall.section === "pick") return [`Build call: pick\n- picks from: ${buildCall.pickStatus}`];
    return [`Build call: build\n- claimed Issue: ${buildCall.issue}`];
  }

  private static gateRoundSections(gateRound: GateRoundAssessment | undefined): string[] {
    if (gateRound === undefined) return [];
    return [`Gate round: ${String(gateRound.round)} of ${String(gateRound.maxGateRounds)} (${gateRound.mode})`];
  }

  private static checkedHeadSections(checkedHead: string | undefined): string[] {
    if (checkedHead === undefined) return [];
    return [`Checked head: ${checkedHead}`];
  }

  private static statusLinesSection(statusLines: boolean): string {
    return `Status Lines: ${statusLines ? "on" : "off"}`;
  }
}
