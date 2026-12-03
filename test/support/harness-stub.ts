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

  static async installPicking(options: { readonly picked: readonly string[]; readonly pickExitCode?: number }): Promise<HarnessStub> {
    const directory = await mkdtemp(path.join(tmpdir(), "thin-factory-harness-stub-"));
    const pickedLines = options.picked.map((identifier) => `${identifier}\\n`).join("");
    const script = [
      "#!/bin/sh",
      'if [ -n "$THIN_FACTORY_PICK_FILE" ]; then',
      `  cat > '${directory}/pick-input'`,
      `  printf '${pickedLines}' > "$THIN_FACTORY_PICK_FILE"`,
      `  exit ${String(options.pickExitCode ?? 0)}`,
      "fi",
      `cat > '${directory}/build-input'`,
      "exit 0",
      "",
    ].join("\n");
    await writeFile(path.join(directory, HarnessStub.CLAUDE_CODE_EXECUTABLE), script, { mode: HarnessStub.EXECUTABLE_MODE });
    return new HarnessStub(directory);
  }

  private static async installWithLastLine(executable: string, lastLine: string): Promise<HarnessStub> {
    const directory = await mkdtemp(path.join(tmpdir(), "thin-factory-harness-stub-"));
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

  recordedPickInput(): Promise<string | undefined> {
    return HarnessStub.readIfWritten(path.join(this.directory, "pick-input"));
  }

  recordedBuildInput(): Promise<string | undefined> {
    return HarnessStub.readIfWritten(path.join(this.directory, "build-input"));
  }

  private static async readIfWritten(filePath: string): Promise<string | undefined> {
    try {
      return await readFile(filePath, "utf8");
    } catch {
      return undefined;
    }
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
