import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";

export interface ProcessOutcome {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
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
  readonly timeoutMilliseconds?: number;
}

type PipedChildProcess = ChildProcessByStdio<Writable, Readable, Readable>;

export class ProcessRunner {
  private static readonly SIGNALLED_EXIT_CODE = -1;

  private static readonly UNREAD_INPUT_ERROR_CODE = "EPIPE";

  private static readonly OUTPUT_DRAIN_MILLISECONDS = 1_000;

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
      let timedOut = false;
      const timeoutTimer = ProcessRunner.startTimer(invocation.timeoutMilliseconds, () => {
        timedOut = true;
        child.kill();
      });
      let drainTimer: NodeJS.Timeout | undefined;
      child.on("exit", () => {
        clearTimeout(timeoutTimer);
        drainTimer = setTimeout(() => {
          ProcessRunner.releaseOutput(child);
        }, ProcessRunner.OUTPUT_DRAIN_MILLISECONDS);
      });
      child.on("error", (error) => {
        clearTimeout(timeoutTimer);
        reject(error);
      });
      child.on("close", (exitCode) => {
        clearTimeout(drainTimer);
        resolve({
          exitCode: exitCode ?? ProcessRunner.SIGNALLED_EXIT_CODE,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
          timedOut,
        });
      });
    });
  }

  private static startTimer(timeoutMilliseconds: number | undefined, onTimeout: () => void): NodeJS.Timeout | undefined {
    if (timeoutMilliseconds === undefined) return undefined;
    return setTimeout(onTimeout, timeoutMilliseconds);
  }

  private static releaseOutput(child: PipedChildProcess): void {
    child.stdout.destroy();
    child.stderr.destroy();
  }
}
