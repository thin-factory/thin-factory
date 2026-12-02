import type { Harness } from "../ports/harness.ts";
import { InstructionLibrary } from "./instruction-library.ts";
import { TriageResultParser, type TriageResult } from "./triage-result.ts";
import type { TriageInput } from "./triage-step.ts";

export class TriageAgent {
  private static readonly NO_PRIORITIES = "None.";
  private static readonly JSON_INDENT = 2;

  private readonly harness: Harness;
  private readonly projectDirectory: string;

  constructor(harness: Harness, projectDirectory: string) {
    this.harness = harness;
    this.projectDirectory = projectDirectory;
  }

  async run(input: TriageInput): Promise<TriageResult> {
    const request = { prompt: await TriageAgent.buildPrompt(input), workingDirectory: this.projectDirectory };
    try {
      return TriageResultParser.parse(await this.harness.run(request));
    } catch (error) {
      return { kind: "failed", report: `The Harness threw: ${TriageAgent.messageOf(error)}` };
    }
  }

  private static messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }

  private static async buildPrompt(input: TriageInput): Promise<string> {
    const instruction = await InstructionLibrary.read("triage");
    return [
      instruction,
      "## Priorities",
      TriageAgent.priorityList(input.priorities),
      ...TriageAgent.guidanceSection(input.guidance),
      "## Backlog Issues",
      JSON.stringify(input.issues, null, TriageAgent.JSON_INDENT),
    ].join("\n\n");
  }

  private static priorityList(priorities: readonly string[]): string {
    if (priorities.length === 0) return TriageAgent.NO_PRIORITIES;
    return priorities.map((priority) => `- ${priority}`).join("\n");
  }

  private static guidanceSection(guidance: string | undefined): string[] {
    if (guidance === undefined) return [];
    return ["## Project guidance", guidance];
  }
}
