import type { Harness } from "../ports/harness.ts";
import type { StartedGate } from "./gate-step.ts";
import { InstructionLibrary } from "./instruction-library.ts";
import { ReviewabilityResultParser, type ReviewabilityResult } from "./reviewability-result.ts";

export interface ReviewabilityAgentEnvironment {
  readonly projectDirectory: string;
  readonly pullRequestDirectory: string;
  readonly guidance?: string;
}

export class ReviewabilityAgent {
  private readonly harness: Harness;
  private readonly environment: ReviewabilityAgentEnvironment;

  constructor(harness: Harness, environment: ReviewabilityAgentEnvironment) {
    this.harness = harness;
    this.environment = environment;
  }

  async run(startedGate: StartedGate): Promise<ReviewabilityResult> {
    const request = { prompt: await this.buildPrompt(startedGate), workingDirectory: this.environment.projectDirectory };
    try {
      return ReviewabilityResultParser.parse(await this.harness.run(request));
    } catch (error) {
      return { verdict: "fail", report: `The Harness threw: ${ReviewabilityAgent.messageOf(error)}` };
    }
  }

  private static messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }

  private async buildPrompt(startedGate: StartedGate): Promise<string> {
    const instruction = await InstructionLibrary.read("reviewability-check");
    const { issue } = startedGate;
    return [
      instruction,
      "## Issue",
      `Identifier: ${issue.identifier}`,
      `Title: ${issue.title}`,
      "Description:",
      issue.description,
      "## PR description",
      startedGate.pullRequestBody,
      "## PR head checkout",
      this.environment.pullRequestDirectory,
      ...this.guidanceSection(),
    ].join("\n\n");
  }

  private guidanceSection(): string[] {
    const guidance = this.environment.guidance;
    if (guidance === undefined) return [];
    return ["## Project guidance", guidance];
  }
}
