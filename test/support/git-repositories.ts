import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ProcessRunner } from "../../src/process/process-runner.ts";

export class GitRepositories {
  static readonly FACTORY_BRANCH = "factory/FAC-1";

  private static readonly PROCESS_RUNNER = new ProcessRunner();

  static async git(workingDirectory: string, args: readonly string[]): Promise<string> {
    const outcome = await GitRepositories.PROCESS_RUNNER.run({ command: "git", args, workingDirectory });
    assert.equal(outcome.exitCode, 0, outcome.stderr);
    return outcome.stdout.trim();
  }

  static async withFactoryBranch(): Promise<{ readonly workingDirectory: string; readonly remoteDirectory: string }> {
    const root = await mkdtemp(path.join(tmpdir(), "factory-git-repository-"));
    const remoteDirectory = path.join(root, "remote.git");
    const workingDirectory = path.join(root, "work");
    await mkdir(remoteDirectory);
    await mkdir(workingDirectory);
    await GitRepositories.git(remoteDirectory, ["init", "--bare", "--quiet"]);
    await GitRepositories.git(workingDirectory, ["-c", "init.defaultBranch=main", "init", "--quiet"]);
    await GitRepositories.git(workingDirectory, ["config", "user.name", "Factory Test"]);
    await GitRepositories.git(workingDirectory, ["config", "user.email", "factory-test@example.com"]);
    await GitRepositories.git(workingDirectory, ["config", "commit.gpgsign", "false"]);
    await writeFile(path.join(workingDirectory, "README.md"), "Kudos\n");
    await GitRepositories.git(workingDirectory, ["add", "README.md"]);
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "-m", "Start"]);
    await GitRepositories.git(workingDirectory, ["checkout", "--quiet", "-b", GitRepositories.FACTORY_BRANCH]);
    await writeFile(path.join(workingDirectory, "kudos.md"), "Thanks\n");
    await GitRepositories.git(workingDirectory, ["add", "kudos.md"]);
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "-m", "Let visitors leave kudos"]);
    return { workingDirectory, remoteDirectory };
  }
}
