import assert from "node:assert/strict";
import { access, chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Octokit } from "@octokit/rest";
import { GitHubCodeHost } from "../../../src/adapters/github/github-code-host.ts";
import { ProcessRunner, type ProcessInvocation, type ProcessOutcome } from "../../../src/process/process-runner.ts";

const REPOSITORY = "mohasarc/kudospage";
const BRANCH = "factory/FAC-1";
const PULL_REQUEST_URL = "https://github.com/mohasarc/kudospage/pull/7";
const PULL_REQUEST_NUMBER = 7;
const CREATED_STATUS = 201;
const TOKEN = "ghp_factory";

interface CreatedPullRequest {
  readonly body: unknown;
  readonly remoteBranchHead: string;
}

class GitRepositories {
  private static readonly PROCESS_RUNNER = new ProcessRunner();

  static async git(workingDirectory: string, args: readonly string[]): Promise<string> {
    const outcome = await GitRepositories.PROCESS_RUNNER.run({ command: "git", args, workingDirectory });
    assert.equal(outcome.exitCode, 0, outcome.stderr);
    return outcome.stdout.trim();
  }

  static async withFactoryBranch(): Promise<{ readonly workingDirectory: string; readonly remoteDirectory: string }> {
    const root = await mkdtemp(path.join(tmpdir(), "factory-github-code-host-"));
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
    await GitRepositories.git(workingDirectory, ["checkout", "--quiet", "-b", BRANCH]);
    await writeFile(path.join(workingDirectory, "kudos.md"), "Thanks\n");
    await GitRepositories.git(workingDirectory, ["add", "kudos.md"]);
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "-m", "Let visitors leave kudos"]);
    return { workingDirectory, remoteDirectory };
  }
}

class RecordingProcessRunner extends ProcessRunner {
  readonly invocations: ProcessInvocation[] = [];

  override run(invocation: ProcessInvocation): Promise<ProcessOutcome> {
    this.invocations.push(invocation);
    return super.run(invocation);
  }
}

class ScriptedGitHub {
  readonly createdPullRequests: CreatedPullRequest[] = [];
  private readonly remoteDirectory: string;

  constructor(remoteDirectory: string) {
    this.remoteDirectory = remoteDirectory;
  }

  octokit(): Octokit {
    return new Octokit({ request: { fetch: this.fetch } });
  }

  private readonly fetch: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url === `https://api.github.com/repos/${REPOSITORY}`) return ScriptedGitHub.json(200, { default_branch: "main" });
    if (url === `https://api.github.com/repos/${REPOSITORY}/pulls` && init?.method === "POST") {
      const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      const remoteBranchHead = await GitRepositories.git(this.remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]);
      this.createdPullRequests.push({ body, remoteBranchHead });
      return ScriptedGitHub.json(CREATED_STATUS, { number: PULL_REQUEST_NUMBER, html_url: PULL_REQUEST_URL });
    }
    return ScriptedGitHub.json(404, { message: `Not scripted: ${url}` });
  };

  private static json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }
}

describe("GitHubCodeHost.openPullRequest", () => {
  it("pushes the branch to the push URL, then opens a PR against the default branch", async () => {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    const gitHub = new ScriptedGitHub(remoteDirectory);
    const codeHost = new GitHubCodeHost({
      octokit: gitHub.octokit(),
      repository: REPOSITORY,
      pushUrl: remoteDirectory,
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    const pullRequest = await codeHost.openPullRequest({
      branch: BRANCH,
      title: "Let visitors leave kudos",
      body: "## Why\n\nVisitors want to say thanks.\n",
      branchSource: workingDirectory,
    });

    assert.deepEqual(pullRequest, { number: PULL_REQUEST_NUMBER, url: PULL_REQUEST_URL });
    assert.deepEqual(gitHub.createdPullRequests, [
      {
        body: { head: BRANCH, base: "main", title: "Let visitors leave kudos", body: "## Why\n\nVisitors want to say thanks.\n" },
        remoteBranchHead: await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]),
      },
    ]);
  });

  it("pushes with the token in that invocation's environment and nothing else from the CLI's", async () => {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    const processRunner = new RecordingProcessRunner();
    const codeHost = new GitHubCodeHost({
      octokit: new ScriptedGitHub(remoteDirectory).octokit(),
      repository: REPOSITORY,
      pushUrl: remoteDirectory,
      token: TOKEN,
      processRunner,
    });

    await codeHost.openPullRequest({ branch: BRANCH, title: "Let visitors leave kudos", body: "", branchSource: workingDirectory });

    const basicCredentials = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
    assert.deepEqual(
      processRunner.invocations.map((invocation) => invocation.environment),
      processRunner.invocations.map(() => ({
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: devNull,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.extraheader",
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basicCredentials}`,
      })),
    );
    assert.ok(processRunner.invocations.length > 0);
  });

  it("rejects with git's error and opens no PR when the push fails", async () => {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    const gitHub = new ScriptedGitHub(remoteDirectory);
    const codeHost = new GitHubCodeHost({
      octokit: gitHub.octokit(),
      repository: REPOSITORY,
      pushUrl: path.join(remoteDirectory, "missing.git"),
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    const opening = codeHost.openPullRequest({ branch: BRANCH, title: "Let visitors leave kudos", body: "", branchSource: workingDirectory });

    await assert.rejects(opening, /Pushing factory\/FAC-1 failed:[\s\S]*does not appear to be a git repository/);
    assert.deepEqual(gitHub.createdPullRequests, []);
  });

  it("ignores the working copy's hooks and url rewrites when pushing", async () => {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    const decoyDirectory = `${remoteDirectory}-decoy`;
    await mkdir(decoyDirectory);
    await GitRepositories.git(decoyDirectory, ["init", "--bare", "--quiet"]);
    await GitRepositories.git(workingDirectory, ["config", `url.${decoyDirectory}.insteadOf`, remoteDirectory]);
    const hookMarker = path.join(workingDirectory, "..", "pre-push-ran");
    const prePushHook = path.join(workingDirectory, ".git", "hooks", "pre-push");
    await writeFile(prePushHook, `#!/bin/sh\ntouch "${hookMarker}"\n`);
    await chmod(prePushHook, 0o755);
    const codeHost = new GitHubCodeHost({
      octokit: new ScriptedGitHub(remoteDirectory).octokit(),
      repository: REPOSITORY,
      pushUrl: remoteDirectory,
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    await codeHost.openPullRequest({ branch: BRANCH, title: "Let visitors leave kudos", body: "", branchSource: workingDirectory });

    await assert.rejects(access(hookMarker));
    assert.equal(
      await GitRepositories.git(remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]),
      await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]),
    );
    assert.equal(await GitRepositories.git(decoyDirectory, ["branch", "--list"]), "");
  });
});
