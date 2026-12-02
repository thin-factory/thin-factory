import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export class HarnessStub {
  private static readonly EXECUTABLE_MODE = 0o755;

  readonly directory: string;

  private constructor(directory: string) {
    this.directory = directory;
  }

  static install(exitCode: number): Promise<HarnessStub> {
    return HarnessStub.installWithLastLine(`exit ${String(exitCode)}`);
  }

  static installFailing(exitCode: number, reason: string): Promise<HarnessStub> {
    return HarnessStub.installWithLastLine(`echo '${reason}' >&2; exit ${String(exitCode)}`);
  }

  static installHanging(): Promise<HarnessStub> {
    return HarnessStub.installWithLastLine("sleep 30; true");
  }

  private static async installWithLastLine(lastLine: string): Promise<HarnessStub> {
    const directory = await mkdtemp(path.join(tmpdir(), "factory-harness-stub-"));
    const script = ["#!/bin/sh", `cat > '${directory}/input'`, `env > '${directory}/environment'`, lastLine, ""].join("\n");
    await writeFile(path.join(directory, "claude"), script, { mode: HarnessStub.EXECUTABLE_MODE });
    return new HarnessStub(directory);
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
