import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export class ClaudeStub {
  private static readonly EXECUTABLE_MODE = 0o755;

  readonly directory: string;

  private constructor(directory: string) {
    this.directory = directory;
  }

  static install(exitCode: number): Promise<ClaudeStub> {
    return ClaudeStub.installWithLastLine(`exit ${String(exitCode)}`);
  }

  static installFailing(exitCode: number, reason: string): Promise<ClaudeStub> {
    return ClaudeStub.installWithLastLine(`echo '${reason}' >&2; exit ${String(exitCode)}`);
  }

  static installHanging(): Promise<ClaudeStub> {
    return ClaudeStub.installWithLastLine("sleep 30; true");
  }

  private static async installWithLastLine(lastLine: string): Promise<ClaudeStub> {
    const directory = await mkdtemp(path.join(tmpdir(), "factory-claude-stub-"));
    const script = ["#!/bin/sh", `cat > '${directory}/input'`, `env > '${directory}/environment'`, lastLine, ""].join("\n");
    await writeFile(path.join(directory, "claude"), script, { mode: ClaudeStub.EXECUTABLE_MODE });
    return new ClaudeStub(directory);
  }

  searchPath(): string {
    return [this.directory, process.env.PATH ?? ""].join(path.delimiter);
  }

  recordedInput(): Promise<string> {
    return readFile(path.join(this.directory, "input"), "utf8");
  }

  async recordedVariableNames(): Promise<string[]> {
    const environmentLines = await readFile(path.join(this.directory, "environment"), "utf8");
    return environmentLines
      .split("\n")
      .filter((environmentLine) => environmentLine.includes("="))
      .map((environmentLine) => environmentLine.slice(0, environmentLine.indexOf("=")));
  }
}
