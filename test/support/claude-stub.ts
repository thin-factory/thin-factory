import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export class ClaudeStub {
  private static readonly EXECUTABLE_MODE = 0o755;

  readonly directory: string;

  private constructor(directory: string) {
    this.directory = directory;
  }

  static async install(exitCode: number): Promise<ClaudeStub> {
    const directory = await mkdtemp(path.join(tmpdir(), "factory-claude-stub-"));
    const script = ["#!/bin/sh", `cat > '${directory}/input'`, `exit ${String(exitCode)}`, ""].join("\n");
    await writeFile(path.join(directory, "claude"), script, { mode: ClaudeStub.EXECUTABLE_MODE });
    return new ClaudeStub(directory);
  }

  searchPath(): string {
    return [this.directory, process.env.PATH ?? ""].join(path.delimiter);
  }

  recordedInput(): Promise<string> {
    return readFile(path.join(this.directory, "input"), "utf8");
  }
}
