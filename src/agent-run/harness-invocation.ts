import type { ProcessInvocation } from "./process-runner.ts";

export const HARNESS_NAMES = ["claude-code", "codex"] as const;

export type HarnessName = (typeof HARNESS_NAMES)[number];

export interface HarnessSelection {
  readonly harness: HarnessName;
  readonly model?: string;
}

export class HarnessInvocation {
  private static readonly COMMANDS: Readonly<Record<HarnessName, string>> = { "claude-code": "claude", codex: "codex" };

  private static readonly CLAUDE_CODE_HEADLESS_ARGS = ["-p", "--permission-mode", "bypassPermissions"];

  private static readonly CODEX_HEADLESS_ARGS = ["exec", "--dangerously-bypass-approvals-and-sandbox"];

  private static readonly CODEX_PROMPT_FROM_INPUT_ARG = "-";

  static for(selection: HarnessSelection, prompt: string, projectDirectory: string): ProcessInvocation {
    return {
      command: HarnessInvocation.COMMANDS[selection.harness],
      args: HarnessInvocation.argsFor(selection, projectDirectory),
      workingDirectory: projectDirectory,
      input: prompt,
    };
  }

  private static argsFor(selection: HarnessSelection, projectDirectory: string): string[] {
    switch (selection.harness) {
      case "claude-code":
        return [...HarnessInvocation.CLAUDE_CODE_HEADLESS_ARGS, ...HarnessInvocation.optionalArgs("--model", selection.model)];
      case "codex":
        return [
          ...HarnessInvocation.CODEX_HEADLESS_ARGS,
          "-C",
          projectDirectory,
          ...HarnessInvocation.optionalArgs("-m", selection.model),
          HarnessInvocation.CODEX_PROMPT_FROM_INPUT_ARG,
        ];
    }
  }

  private static optionalArgs(flag: string, value: string | undefined): string[] {
    if (value === undefined) return [];
    return [flag, value];
  }
}
