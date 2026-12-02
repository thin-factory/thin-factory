import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export class HarnessStub {
  private static readonly EXECUTABLE_MODE = 0o755;

  private static readonly CLAUDE_CODE_EXECUTABLE = "claude";

  readonly directory: string;

  private constructor(directory: string) {
    this.directory = directory;
  }

  static install(exitCode: number): Promise<HarnessStub> {
    return HarnessStub.installAs(HarnessStub.CLAUDE_CODE_EXECUTABLE, exitCode);
  }

  static installAs(executable: string, exitCode: number): Promise<HarnessStub> {
    return HarnessStub.installWithLastLine(executable, `exit ${String(exitCode)}`);
  }

  static installFailing(exitCode: number, reason: string): Promise<HarnessStub> {
    return HarnessStub.installWithLastLine(HarnessStub.CLAUDE_CODE_EXECUTABLE, `echo '${reason}' >&2; exit ${String(exitCode)}`);
  }

  static installHanging(): Promise<HarnessStub> {
    return HarnessStub.installWithLastLine(HarnessStub.CLAUDE_CODE_EXECUTABLE, "sleep 30; true");
  }

  private static async installWithLastLine(executable: string, lastLine: string): Promise<HarnessStub> {
    const directory = await mkdtemp(path.join(tmpdir(), "factory-harness-stub-"));
    const script = ["#!/bin/sh", `printf '%s\\n' "$@" > '${directory}/arguments'`, `cat > '${directory}/input'`, `env > '${directory}/environment'`, lastLine, ""].join("\n");
    await writeFile(path.join(directory, executable), script, { mode: HarnessStub.EXECUTABLE_MODE });
    return new HarnessStub(directory);
  }

  searchPath(): string {
    return [this.directory, process.env.PATH ?? ""].join(path.delimiter);
  }

  recordedInput(): Promise<string> {
    return readFile(path.join(this.directory, "input"), "utf8");
  }

  async recordedArguments(): Promise<string[]> {
    const argumentLines = await readFile(path.join(this.directory, "arguments"), "utf8");
    return argumentLines.split("\n").slice(0, -1);
  }

  async recordedVariableNames(): Promise<string[]> {
    const environmentLines = await readFile(path.join(this.directory, "environment"), "utf8");
    return environmentLines
      .split("\n")
      .filter((environmentLine) => environmentLine.includes("="))
      .map((environmentLine) => environmentLine.slice(0, environmentLine.indexOf("=")));
  }
}
