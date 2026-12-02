import type { ProcessInvocation } from "./process-runner.ts";

export const HARNESS_NAMES = ["claude-code"] as const;

export type HarnessName = (typeof HARNESS_NAMES)[number];

export interface HarnessSelection {
  readonly harness: HarnessName;
  readonly model?: string;
}

export class HarnessInvocation {
  private static readonly CLAUDE_CODE_COMMAND = "claude";

  private static readonly CLAUDE_CODE_HEADLESS_ARGS = ["-p", "--permission-mode", "bypassPermissions"];

  static for(selection: HarnessSelection, prompt: string, projectDirectory: string): ProcessInvocation {
    const modelArgs = selection.model === undefined ? [] : ["--model", selection.model];
    return {
      command: HarnessInvocation.CLAUDE_CODE_COMMAND,
      args: [...HarnessInvocation.CLAUDE_CODE_HEADLESS_ARGS, ...modelArgs],
      workingDirectory: projectDirectory,
      input: prompt,
    };
  }
}
