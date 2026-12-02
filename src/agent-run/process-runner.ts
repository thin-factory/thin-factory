import { spawn } from "node:child_process";
import type { Writable } from "node:stream";

export interface ProcessOutcome {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ProcessOutputStreams {
  readonly stdout: Writable;
  readonly stderr: Writable;
}

export interface ProcessInvocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly workingDirectory: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly input?: string;
  readonly forwardOutputTo?: ProcessOutputStreams;
}

export class ProcessRunner {
  private static readonly SIGNALLED_EXIT_CODE = -1;

  private static readonly UNREAD_INPUT_ERROR_CODE = "EPIPE";

  run(invocation: ProcessInvocation): Promise<ProcessOutcome> {
    return new Promise((resolve, reject) => {
      const child = spawn(invocation.command, invocation.args, {
        cwd: invocation.workingDirectory,
        env: invocation.environment ?? process.env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      child.stdin.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== ProcessRunner.UNREAD_INPUT_ERROR_CODE) reject(error);
      });
      child.stdin.end(invocation.input ?? "");
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      child.stdout.on("data", (chunk: Buffer) => {
        stdoutChunks.push(chunk);
        invocation.forwardOutputTo?.stdout.write(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderrChunks.push(chunk);
        invocation.forwardOutputTo?.stderr.write(chunk);
      });
      child.on("error", reject);
      child.on("close", (exitCode) => {
        resolve({
          exitCode: exitCode ?? ProcessRunner.SIGNALLED_EXIT_CODE,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
        });
      });
    });
  }
}
