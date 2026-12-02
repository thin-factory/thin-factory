import assert from "node:assert/strict";
import { access, chmod, mkdir, writeFile } from "node:fs/promises";
import { devNull } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Octokit } from "@octokit/rest";
import { GitHubCodeHost } from "../../../src/adapters/github/github-code-host.ts";
import type { PullRequest } from "../../../src/ports/code-host.ts";
import { ProcessRunner, type ProcessInvocation, type ProcessOutcome } from "../../../src/process/process-runner.ts";
import { GitRepositories } from "../../support/git-repositories.ts";

const REPOSITORY = "mohasarc/kudospage";
const BRANCH = GitRepositories.FACTORY_BRANCH;
const PULL_REQUEST_URL = "https://github.com/mohasarc/kudospage/pull/7";
const PULL_REQUEST_NUMBER = 7;
const CREATED_STATUS = 201;
const TOKEN = "ghp_factory";

interface CreatedPullRequest {
  readonly body: unknown;
  readonly remoteBranchHead: string;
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

class ScriptedGitHubReads {
  readonly requestedPaths: string[] = [];
  readonly requestedUrls: URL[] = [];
  private readonly responses: ReadonlyMap<string, unknown>;

  constructor(responses: Readonly<Record<string, unknown>>) {
    this.responses = new Map(Object.entries(responses));
  }

  codeHost(): GitHubCodeHost {
    return new GitHubCodeHost({
      octokit: new Octokit({ request: { fetch: this.fetch } }),
      repository: REPOSITORY,
      pushUrl: "https://github.com/mohasarc/kudospage.git",
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });
  }

  private readonly fetch: typeof fetch = (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    this.requestedPaths.push(url.pathname);
    this.requestedUrls.push(url);
    const body = this.responses.get(url.pathname);
    if (body === undefined) return Promise.resolve(ScriptedGitHubReads.respond(url, { message: `Not scripted: ${url.pathname}` }, 404));
    return Promise.resolve(ScriptedGitHubReads.respond(url, body, 200));
  };

  private static respond(url: URL, body: unknown, status: number): Response {
    const response = Response.json(body, { status });
    Object.defineProperty(response, "url", { value: url.toString() });
    return response;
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

  it("pushes the branch from a git bundle", async () => {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    const bundlePath = path.join(workingDirectory, "..", "branch.bundle");
    await GitRepositories.git(workingDirectory, ["bundle", "create", "--quiet", bundlePath, `refs/heads/${BRANCH}`]);
    const codeHost = new GitHubCodeHost({
      octokit: new ScriptedGitHub(remoteDirectory).octokit(),
      repository: REPOSITORY,
      pushUrl: remoteDirectory,
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    await codeHost.openPullRequest({ branch: BRANCH, title: "Let visitors leave kudos", body: "", branchSource: bundlePath });

    assert.equal(
      await GitRepositories.git(remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]),
      await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]),
    );
  });

  it("replaces a stale remote branch that no open PR uses, such as one left by an earlier Build", async () => {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    await GitRepositories.git(workingDirectory, ["push", "--quiet", remoteDirectory, `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "--amend", "-m", "Let visitors leave kudos, built again"]);
    const gitHub = new ScriptedGitHub(remoteDirectory);
    const codeHost = new GitHubCodeHost({ octokit: gitHub.octokit(), repository: REPOSITORY, pushUrl: remoteDirectory, token: TOKEN, processRunner: new ProcessRunner() });

    await codeHost.openPullRequest({ branch: BRANCH, title: "Let visitors leave kudos", body: "", branchSource: workingDirectory });

    assert.equal(
      await GitRepositories.git(remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]),
      await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]),
    );
    assert.equal(gitHub.createdPullRequests.length, 1);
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

describe("GitHubCodeHost.pushPullRequestBranch", () => {
  async function withPushedFactoryBranch() {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    await GitRepositories.git(workingDirectory, ["push", "--quiet", remoteDirectory, `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
    const codeHost = new GitHubCodeHost({
      octokit: new ScriptedGitHub(remoteDirectory).octokit(),
      repository: REPOSITORY,
      pushUrl: remoteDirectory,
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });
    const bundlePath = path.join(workingDirectory, "..", "branch.bundle");
    return { workingDirectory, remoteDirectory, codeHost, bundlePath };
  }

  it("pushes a fix on top of the PR's branch from a git bundle", async () => {
    const { workingDirectory, remoteDirectory, codeHost, bundlePath } = await withPushedFactoryBranch();
    await writeFile(path.join(workingDirectory, "kudos.md"), "Thanks, with before and after\n");
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "--all", "-m", "Show kudos before and after"]);
    await GitRepositories.git(workingDirectory, ["bundle", "create", "--quiet", bundlePath, `refs/heads/${BRANCH}`]);

    await codeHost.pushPullRequestBranch({ branch: BRANCH, branchSource: bundlePath });

    assert.equal(
      await GitRepositories.git(remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]),
      await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]),
    );
  });

  it("rejects with git's error and leaves the PR's branch as it was when the fix rewrote it", async () => {
    const { workingDirectory, remoteDirectory, codeHost, bundlePath } = await withPushedFactoryBranch();
    const pushedHead = await GitRepositories.git(remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]);
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "--amend", "-m", "Rewrite the kudos commit"]);
    await GitRepositories.git(workingDirectory, ["bundle", "create", "--quiet", bundlePath, `refs/heads/${BRANCH}`]);

    const pushing = codeHost.pushPullRequestBranch({ branch: BRANCH, branchSource: bundlePath });

    await assert.rejects(pushing, /Pushing factory\/FAC-1 failed:[\s\S]*rejected/);
    assert.equal(await GitRepositories.git(remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]), pushedHead);
  });
});

describe("GitHubCodeHost.updatePullRequestFromMain", () => {
  async function withMainMovedPastPullRequest() {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    await GitRepositories.git(workingDirectory, ["push", "--quiet", remoteDirectory, "refs/heads/main:refs/heads/main", `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
    const pullRequestHead = await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]);
    await GitRepositories.git(workingDirectory, ["checkout", "--quiet", "main"]);
    await commitOnMain(workingDirectory, remoteDirectory, { file: "guestbook.md", content: "Sign here\n", message: "Add a guestbook" });
    return { workingDirectory, remoteDirectory, pullRequest: pullRequestOn(pullRequestHead) };
  }

  async function commitOnMain(workingDirectory: string, remoteDirectory: string, change: { readonly file: string; readonly content: string; readonly message: string }) {
    await GitRepositories.git(workingDirectory, ["checkout", "--quiet", "main"]);
    await writeFile(path.join(workingDirectory, change.file), change.content);
    await GitRepositories.git(workingDirectory, ["add", change.file]);
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "-m", change.message]);
    await GitRepositories.git(workingDirectory, ["push", "--quiet", remoteDirectory, "refs/heads/main:refs/heads/main"]);
  }

  function pullRequestOn(headSha: string): PullRequest {
    return { number: PULL_REQUEST_NUMBER, url: PULL_REQUEST_URL, branch: BRANCH, headSha, body: "", state: "open", fromFork: false };
  }

  function codeHostPushingTo(remoteDirectory: string, processRunner: ProcessRunner = new ProcessRunner()): GitHubCodeHost {
    return new GitHubCodeHost({ octokit: new ScriptedGitHub(remoteDirectory).octokit(), repository: REPOSITORY, pushUrl: remoteDirectory, token: TOKEN, processRunner });
  }

  it("merges the default branch into the PR's branch and pushes it without force", async () => {
    const { remoteDirectory, pullRequest } = await withMainMovedPastPullRequest();

    const outcome = await codeHostPushingTo(remoteDirectory).updatePullRequestFromMain(pullRequest);

    assert.equal(outcome, "updated");
    const remoteBranch = `refs/heads/${BRANCH}`;
    assert.equal(await GitRepositories.git(remoteDirectory, ["rev-parse", `${remoteBranch}^1`]), pullRequest.headSha);
    assert.equal(await GitRepositories.git(remoteDirectory, ["rev-parse", `${remoteBranch}^2`]), await GitRepositories.git(remoteDirectory, ["rev-parse", "refs/heads/main"]));
    assert.equal(await GitRepositories.git(remoteDirectory, ["show", `${remoteBranch}:kudos.md`]), "Thanks");
    assert.equal(await GitRepositories.git(remoteDirectory, ["show", `${remoteBranch}:guestbook.md`]), "Sign here");
  });

  it("keeps a resolution the branch already holds, so a conflict resolved by merging the default branch does not come back when main moves again", async () => {
    const { workingDirectory, remoteDirectory } = await GitRepositories.withFactoryBranch();
    await GitRepositories.git(workingDirectory, ["push", "--quiet", remoteDirectory, "refs/heads/main:refs/heads/main", `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
    await commitOnMain(workingDirectory, remoteDirectory, { file: "kudos.md", content: "Kudos live in the guestbook now\n", message: "Move kudos into the guestbook" });
    await GitRepositories.git(workingDirectory, ["checkout", "--quiet", BRANCH]);
    const conflictingMerge = await new ProcessRunner().run({ command: "git", args: ["merge", "--quiet", "main"], workingDirectory });
    assert.notEqual(conflictingMerge.exitCode, 0);
    await writeFile(path.join(workingDirectory, "kudos.md"), "Thanks, in the guestbook\n");
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "--all", "--no-edit"]);
    await GitRepositories.git(workingDirectory, ["push", "--quiet", remoteDirectory, `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
    const resolvedHead = await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]);
    await commitOnMain(workingDirectory, remoteDirectory, { file: "guestbook.md", content: "Sign here\n", message: "Add a guestbook" });

    const outcome = await codeHostPushingTo(remoteDirectory).updatePullRequestFromMain(pullRequestOn(resolvedHead));

    assert.equal(outcome, "updated");
    const remoteBranch = `refs/heads/${BRANCH}`;
    assert.equal(await GitRepositories.git(remoteDirectory, ["rev-parse", `${remoteBranch}^1`]), resolvedHead);
    assert.equal(await GitRepositories.git(remoteDirectory, ["show", `${remoteBranch}:kudos.md`]), "Thanks, in the guestbook");
  });

  it("returns conflicts and leaves the branch as it was when the PR conflicts with the default branch", async () => {
    const { workingDirectory, remoteDirectory, pullRequest } = await withMainMovedPastPullRequest();
    await commitOnMain(workingDirectory, remoteDirectory, { file: "kudos.md", content: "Kudos live in the guestbook now\n", message: "Move kudos into the guestbook" });

    const outcome = await codeHostPushingTo(remoteDirectory).updatePullRequestFromMain(pullRequest);

    assert.equal(outcome, "conflicts");
    assert.equal(await GitRepositories.git(remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]), pullRequest.headSha);
  });

  it("rejects with git's error and leaves the branch when it moved since the PR was read", async () => {
    const { workingDirectory, remoteDirectory, pullRequest } = await withMainMovedPastPullRequest();
    await GitRepositories.git(workingDirectory, ["checkout", "--quiet", BRANCH]);
    await writeFile(path.join(workingDirectory, "kudos.md"), "Thanks, again\n");
    await GitRepositories.git(workingDirectory, ["commit", "--quiet", "--all", "-m", "Thank visitors again"]);
    await GitRepositories.git(workingDirectory, ["push", "--quiet", remoteDirectory, `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
    const movedHead = await GitRepositories.git(workingDirectory, ["rev-parse", BRANCH]);

    const updating = codeHostPushingTo(remoteDirectory).updatePullRequestFromMain(pullRequest);

    await assert.rejects(updating, /Updating factory\/FAC-1 failed:[\s\S]*rejected/);
    assert.equal(await GitRepositories.git(remoteDirectory, ["rev-parse", `refs/heads/${BRANCH}`]), movedHead);
  });

  it("updates with the token in that invocation's environment and nothing else from the CLI's", async () => {
    const { remoteDirectory, pullRequest } = await withMainMovedPastPullRequest();
    const processRunner = new RecordingProcessRunner();

    await codeHostPushingTo(remoteDirectory, processRunner).updatePullRequestFromMain(pullRequest);

    const basicCredentials = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
    assert.ok(processRunner.invocations.length > 0);
    for (const invocation of processRunner.invocations) {
      assert.deepEqual(invocation.environment, {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: devNull,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.extraheader",
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basicCredentials}`,
      });
    }
  });
});

describe("GitHubCodeHost.updatePullRequest", () => {
  it("replaces the PR's title and body", async () => {
    const updates: unknown[] = [];
    const fetchUpdate: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      updates.push({ method: init?.method, path: url.pathname, body });
      return Promise.resolve(Response.json({ number: PULL_REQUEST_NUMBER, html_url: PULL_REQUEST_URL }));
    };
    const codeHost = new GitHubCodeHost({
      octokit: new Octokit({ request: { fetch: fetchUpdate } }),
      repository: REPOSITORY,
      pushUrl: "https://github.com/mohasarc/kudospage.git",
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    await codeHost.updatePullRequest(PULL_REQUEST_NUMBER, { title: "Let visitors leave kudos", body: "## Why\n\nWith before and after.\n" });

    assert.deepEqual(updates, [
      {
        method: "PATCH",
        path: `/repos/${REPOSITORY}/pulls/${String(PULL_REQUEST_NUMBER)}`,
        body: { title: "Let visitors leave kudos", body: "## Why\n\nWith before and after.\n" },
      },
    ]);
  });
});

describe("GitHubCodeHost.closePullRequest", () => {
  it("closes the PR through the pulls API without deleting its branch", async () => {
    const requests: unknown[] = [];
    const fetchClose: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ method: init?.method, path: url.pathname, body });
      return Promise.resolve(Response.json({ number: PULL_REQUEST_NUMBER, html_url: PULL_REQUEST_URL, state: "closed" }));
    };
    const codeHost = new GitHubCodeHost({
      octokit: new Octokit({ request: { fetch: fetchClose } }),
      repository: REPOSITORY,
      pushUrl: "https://github.com/mohasarc/kudospage.git",
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    await codeHost.closePullRequest(PULL_REQUEST_NUMBER);

    assert.deepEqual(requests, [
      {
        method: "PATCH",
        path: `/repos/${REPOSITORY}/pulls/${String(PULL_REQUEST_NUMBER)}`,
        body: { state: "closed" },
      },
    ]);
  });
});

describe("GitHubCodeHost.closePullRequest deleting its branch", () => {
  it("closes the PR, then deletes its head branch through the git refs API", async () => {
    const requests: unknown[] = [];
    const fetchClose: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ method: init?.method, path: decodeURIComponent(url.pathname), body });
      if (init?.method === "DELETE") return Promise.resolve(new Response(null, { status: 204 }));
      return Promise.resolve(Response.json({ number: PULL_REQUEST_NUMBER, html_url: PULL_REQUEST_URL, state: "closed", head: { ref: BRANCH } }));
    };
    const codeHost = new GitHubCodeHost({
      octokit: new Octokit({ request: { fetch: fetchClose } }),
      repository: REPOSITORY,
      pushUrl: "https://github.com/mohasarc/kudospage.git",
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    await codeHost.closePullRequest(PULL_REQUEST_NUMBER, { deleteBranch: true });

    assert.deepEqual(requests, [
      { method: "PATCH", path: `/repos/${REPOSITORY}/pulls/${String(PULL_REQUEST_NUMBER)}`, body: { state: "closed" } },
      { method: "DELETE", path: `/repos/${REPOSITORY}/git/refs/heads/${BRANCH}`, body: undefined },
    ]);
  });
});

describe("GitHubCodeHost.closePullRequest deleting a branch that is already gone", () => {
  const MISSING_REFERENCE_STATUS = 422;
  const FORBIDDEN_STATUS = 403;

  function codeHostDeletingWith(deleteStatus: number, message = "Reference does not exist"): GitHubCodeHost {
    const fetchClose: typeof fetch = (_input, init) => {
      if (init?.method === "DELETE") return Promise.resolve(Response.json({ message }, { status: deleteStatus }));
      return Promise.resolve(Response.json({ number: PULL_REQUEST_NUMBER, html_url: PULL_REQUEST_URL, state: "closed", head: { ref: BRANCH } }));
    };
    return new GitHubCodeHost({
      octokit: new Octokit({ request: { fetch: fetchClose } }),
      repository: REPOSITORY,
      pushUrl: "https://github.com/mohasarc/kudospage.git",
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });
  }

  it("treats a branch GitHub reports as missing as deleted", async () => {
    await codeHostDeletingWith(MISSING_REFERENCE_STATUS).closePullRequest(PULL_REQUEST_NUMBER, { deleteBranch: true });
  });

  it("rejects when GitHub refuses to delete the branch for another reason", async () => {
    await assert.rejects(codeHostDeletingWith(FORBIDDEN_STATUS).closePullRequest(PULL_REQUEST_NUMBER, { deleteBranch: true }));
    await assert.rejects(codeHostDeletingWith(MISSING_REFERENCE_STATUS, "Validation Failed").closePullRequest(PULL_REQUEST_NUMBER, { deleteBranch: true }));
  });
});

describe("GitHubCodeHost.mergePullRequest", () => {
  it("merges the PR through the pulls API only while its head is still the given SHA", async () => {
    const requests: unknown[] = [];
    const fetchMerge: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ method: init?.method, path: url.pathname, body });
      return Promise.resolve(Response.json({ sha: "merge-sha", merged: true, message: "Pull Request successfully merged" }));
    };
    const codeHost = new GitHubCodeHost({
      octokit: new Octokit({ request: { fetch: fetchMerge } }),
      repository: REPOSITORY,
      pushUrl: "https://github.com/mohasarc/kudospage.git",
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    await codeHost.mergePullRequest(PULL_REQUEST_NUMBER, "head-sha-2");

    assert.deepEqual(requests, [
      {
        method: "PUT",
        path: `/repos/${REPOSITORY}/pulls/${String(PULL_REQUEST_NUMBER)}/merge`,
        body: { sha: "head-sha-2" },
      },
    ]);
  });
});

describe("GitHubCodeHost.commentOnPullRequest", () => {
  it("comments on the PR's conversation through the issues API", async () => {
    const requests: unknown[] = [];
    const fetchComment: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ method: init?.method, path: url.pathname, body });
      return Promise.resolve(Response.json({ id: 1 }, { status: CREATED_STATUS }));
    };
    const codeHost = new GitHubCodeHost({
      octokit: new Octokit({ request: { fetch: fetchComment } }),
      repository: REPOSITORY,
      pushUrl: "https://github.com/mohasarc/kudospage.git",
      token: TOKEN,
      processRunner: new ProcessRunner(),
    });

    await codeHost.commentOnPullRequest(PULL_REQUEST_NUMBER, "Waiting for the Gate.");

    assert.deepEqual(requests, [
      {
        method: "POST",
        path: `/repos/${REPOSITORY}/issues/${String(PULL_REQUEST_NUMBER)}/comments`,
        body: { body: "Waiting for the Gate." },
      },
    ]);
  });
});

describe("GitHubCodeHost.readPullRequest", () => {
  const pullRequestPath = `/repos/${REPOSITORY}/pulls/${String(PULL_REQUEST_NUMBER)}`;
  const sameRepository = { full_name: REPOSITORY };
  const openPullRequest = {
    number: PULL_REQUEST_NUMBER,
    html_url: PULL_REQUEST_URL,
    state: "open",
    merged: false,
    body: "## Why\n\nVisitors want to say thanks.\n",
    head: { ref: BRANCH, sha: "head-sha-1", repo: sameRepository },
    base: { repo: sameRepository },
  };

  it("maps the PR's number, url, branch, head SHA, body and state", async () => {
    const gitHub = new ScriptedGitHubReads({ [pullRequestPath]: openPullRequest });

    const pullRequest = await gitHub.codeHost().readPullRequest(PULL_REQUEST_NUMBER);

    assert.deepEqual(gitHub.requestedPaths, [pullRequestPath]);
    assert.deepEqual(pullRequest, {
      number: PULL_REQUEST_NUMBER,
      url: PULL_REQUEST_URL,
      branch: BRANCH,
      headSha: "head-sha-1",
      body: "## Why\n\nVisitors want to say thanks.\n",
      state: "open",
      fromFork: false,
    });
  });

  it("reads a PR whose head lives in another repository, or in a deleted one, as from a fork", async () => {
    const forkHead = { ...openPullRequest.head, repo: { full_name: "someone/kudospage" } };
    const deletedForkHead = { ...openPullRequest.head, repo: null };

    for (const head of [forkHead, deletedForkHead]) {
      const gitHub = new ScriptedGitHubReads({ [pullRequestPath]: { ...openPullRequest, head } });
      assert.equal((await gitHub.codeHost().readPullRequest(PULL_REQUEST_NUMBER)).fromFork, true);
    }
  });

  it("reads a merged PR as merged, a closed one as closed and a missing body as empty", async () => {
    const merged = new ScriptedGitHubReads({ [pullRequestPath]: { ...openPullRequest, state: "closed", merged: true } });
    const closed = new ScriptedGitHubReads({ [pullRequestPath]: { ...openPullRequest, state: "closed", body: null } });

    assert.equal((await merged.codeHost().readPullRequest(PULL_REQUEST_NUMBER)).state, "merged");
    const closedPullRequest = await closed.codeHost().readPullRequest(PULL_REQUEST_NUMBER);
    assert.equal(closedPullRequest.state, "closed");
    assert.equal(closedPullRequest.body, "");
  });
});

describe("GitHubCodeHost.listOpenFactoryPullRequests", () => {
  const pullRequestsPath = `/repos/${REPOSITORY}/pulls`;
  const sameRepository = { full_name: REPOSITORY };

  function listedPullRequest(number: number, ref: string, headRepository: { readonly full_name: string } | null) {
    return {
      number,
      html_url: `https://github.com/${REPOSITORY}/pull/${String(number)}`,
      state: "open",
      merged_at: null,
      body: `Decision Brief of #${String(number)}`,
      head: { ref, sha: `head-sha-${String(number)}`, repo: headRepository },
      base: { repo: sameRepository },
    };
  }

  it("returns only the open PRs on factory/ branches of the repository itself", async () => {
    const gitHub = new ScriptedGitHubReads({
      [pullRequestsPath]: [
        listedPullRequest(7, "factory/FAC-1", sameRepository),
        listedPullRequest(8, "factory/FAC-2", { full_name: "someone/kudospage" }),
        listedPullRequest(9, "factory/FAC-3", null),
        listedPullRequest(10, "kudos-copy", sameRepository),
      ],
    });

    const pullRequests = await gitHub.codeHost().listOpenFactoryPullRequests();

    assert.equal(gitHub.requestedUrls[0]?.searchParams.get("state"), "open");
    assert.deepEqual(pullRequests, [
      {
        number: 7,
        url: `https://github.com/${REPOSITORY}/pull/7`,
        branch: "factory/FAC-1",
        headSha: "head-sha-7",
        body: "Decision Brief of #7",
        state: "open",
        fromFork: false,
      },
    ]);
  });
});

describe("GitHubCodeHost.listPullRequestsOn", () => {
  const pullRequestsPath = `/repos/${REPOSITORY}/pulls`;
  const sameRepository = { full_name: REPOSITORY };

  function listedPullRequest(number: number, state: string, mergedAt: string | null) {
    return {
      number,
      html_url: `https://github.com/${REPOSITORY}/pull/${String(number)}`,
      state,
      merged_at: mergedAt,
      body: null,
      head: { ref: BRANCH, sha: `head-sha-${String(number)}`, repo: sameRepository },
      base: { repo: sameRepository },
    };
  }

  it("lists the branch's PRs of the repository itself in every state", async () => {
    const forkPullRequest = { ...listedPullRequest(10, "open", null), head: { ref: BRANCH, sha: "head-sha-10", repo: { full_name: "someone/kudospage" } } };
    const gitHub = new ScriptedGitHubReads({
      [pullRequestsPath]: [listedPullRequest(7, "closed", null), listedPullRequest(8, "closed", "2026-12-02T12:00:00Z"), listedPullRequest(9, "open", null), forkPullRequest],
    });

    const pullRequests = await gitHub.codeHost().listPullRequestsOn(BRANCH);

    const query = gitHub.requestedUrls[0]?.searchParams;
    assert.ok(query);
    assert.equal(query.get("state"), "all");
    assert.equal(query.get("head"), `mohasarc:${BRANCH}`);
    assert.deepEqual(
      pullRequests.map((pullRequest) => [pullRequest.number, pullRequest.state]),
      [
        [7, "closed"],
        [8, "merged"],
        [9, "open"],
      ],
    );
  });
});

describe("GitHubCodeHost.readChecks", () => {
  const headSha = "head-sha-1";
  const workflowsPath = `/repos/${REPOSITORY}/actions/workflows`;
  const ciRunsPath = `/repos/${REPOSITORY}/actions/workflows/11/runs`;
  const checkRunsPath = `/repos/${REPOSITORY}/commits/${headSha}/check-runs`;
  const previewWorkflow = { id: 12, name: "Preview", path: ".github/workflows/preview.yml", state: "active" };
  const ciWorkflow = { id: 11, name: "CI", path: ".github/workflows/ci.yml", state: "active" };
  const workflows = [previewWorkflow, ciWorkflow];

  function ciRun(id: number, createdAt: string, status: string, conclusion: string | null) {
    return { id, name: "CI", status, conclusion, created_at: createdAt, html_url: `https://github.com/${REPOSITORY}/actions/runs/${String(id)}` };
  }

  function scripted(ciRuns: readonly unknown[], repositoryWorkflows: readonly unknown[] = workflows): ScriptedGitHubReads {
    const unrelatedCheckRuns = {
      total_count: 2,
      check_runs: [
        { id: 1, name: "preview", status: "in_progress", conclusion: null },
        { id: 2, name: "codeql", status: "completed", conclusion: "failure" },
      ],
    };
    return new ScriptedGitHubReads({
      [workflowsPath]: { total_count: repositoryWorkflows.length, workflows: repositoryWorkflows },
      [ciRunsPath]: { total_count: ciRuns.length, workflow_runs: ciRuns },
      [checkRunsPath]: unrelatedCheckRuns,
    });
  }

  it("reads the CI workflow's runs on the head SHA and nothing else", async () => {
    const gitHub = scripted([ciRun(101, "2026-12-02T09:00:00Z", "completed", "success")]);

    const checks = await gitHub.codeHost().readChecks(headSha, "CI");

    assert.equal(checks.state, "passed");
    assert.deepEqual(gitHub.requestedPaths, [workflowsPath, ciRunsPath]);
    assert.equal(gitHub.requestedUrls[1]?.searchParams.get("head_sha"), headSha);
  });

  it("reads them as failed when a CI run did not succeed, linking it", async () => {
    const checks = await scripted([ciRun(101, "2026-12-02T09:00:00Z", "completed", "failure")]).codeHost().readChecks(headSha, "CI");

    assert.equal(checks.state, "failed");
    assert.match(checks.summary, /CI.*failure.*actions\/runs\/101/s);
  });

  it("reads them as pending while a CI run is not completed", async () => {
    const checks = await scripted([ciRun(101, "2026-12-02T09:00:00Z", "in_progress", null)]).codeHost().readChecks(headSha, "CI");

    assert.equal(checks.state, "pending");
  });

  it("reads them as pending while the CI workflow has not run on the head SHA", async () => {
    const checks = await scripted([]).codeHost().readChecks(headSha, "CI");

    assert.equal(checks.state, "pending");
  });

  it("reads them as failed when any CI run on the head SHA failed, even if a later one passed", async () => {
    const runs = [ciRun(101, "2026-12-02T09:00:00Z", "completed", "failure"), ciRun(102, "2026-12-02T09:30:00Z", "completed", "success")];

    const checks = await scripted(runs).codeHost().readChecks(headSha, "CI");

    assert.equal(checks.state, "failed");
    assert.match(checks.summary, /actions\/runs\/101/);
  });

  it("reads them as pending while any CI run is still running and none failed", async () => {
    const runs = [ciRun(101, "2026-12-02T09:00:00Z", "completed", "success"), ciRun(102, "2026-12-02T09:30:00Z", "queued", null)];

    const checks = await scripted(runs).codeHost().readChecks(headSha, "CI");

    assert.equal(checks.state, "pending");
  });

  it("reads the runs of the active workflow, skipping deleted and disabled ones of the same name", async () => {
    const retiredWorkflows = [
      { id: 9, name: "CI", path: ".github/workflows/old-ci.yml", state: "deleted" },
      { id: 10, name: "CI", path: ".github/workflows/ci-copy.yml", state: "disabled_manually" },
    ];
    const gitHub = scripted([ciRun(101, "2026-12-02T09:00:00Z", "completed", "success")], [...retiredWorkflows, ...workflows]);

    const checks = await gitHub.codeHost().readChecks(headSha, "CI");

    assert.equal(checks.state, "passed");
    assert.deepEqual(gitHub.requestedPaths, [workflowsPath, ciRunsPath]);
  });

  it("rejects naming the CI workflow when the repository has no active workflow of that name", async () => {
    const deletedCiWorkflow = { ...ciWorkflow, state: "deleted" };

    await assert.rejects(scripted([]).codeHost().readChecks(headSha, "Tests"), /no active workflow named Tests/);
    await assert.rejects(scripted([], [previewWorkflow, deletedCiWorkflow]).codeHost().readChecks(headSha, "CI"), /no active workflow named CI/);
  });

  it("rejects naming every path when several active workflows share the CI workflow's name", async () => {
    const copiedCiWorkflow = { id: 13, name: "CI", path: ".github/workflows/checks.yml", state: "active" };

    await assert.rejects(
      scripted([], [...workflows, copiedCiWorkflow]).codeHost().readChecks(headSha, "CI"),
      /several active workflows named CI.*ci\.yml.*checks\.yml/s,
    );
  });
});

describe("GitHubCodeHost.readOwnerDecision", () => {
  const pullRequestPath = `/repos/${REPOSITORY}/pulls/${String(PULL_REQUEST_NUMBER)}`;
  const reviewsPath = `${pullRequestPath}/reviews`;
  const commentsPath = `/repos/${REPOSITORY}/issues/${String(PULL_REQUEST_NUMBER)}/comments`;
  const sameRepository = { full_name: REPOSITORY };
  const owners = ["mohasarc"];
  const headSha = "head-sha-2";
  const pullRequest = {
    number: PULL_REQUEST_NUMBER,
    html_url: PULL_REQUEST_URL,
    state: "open",
    merged: false,
    body: "## Why\n",
    head: { ref: BRANCH, sha: headSha, repo: sameRepository },
    base: { repo: sameRepository },
  };

  function review(login: string, state: string, commitId: string, submittedAt = "2026-12-02T10:00:00Z") {
    return { user: { login }, state, commit_id: commitId, submitted_at: submittedAt };
  }

  function comment(login: string, body: string, createdAt = "2026-12-02T11:00:00Z") {
    return { user: { login }, body, created_at: createdAt };
  }

  function codeHostWithReviews(reviews: readonly unknown[], comments: readonly unknown[] = []): ScriptedGitHubReads {
    return new ScriptedGitHubReads({ [pullRequestPath]: pullRequest, [reviewsPath]: reviews, [commentsPath]: comments });
  }

  it("reads an Owner's approval of the PR's head as approve", async () => {
    const gitHub = codeHostWithReviews([review("mohasarc", "APPROVED", headSha)]);

    assert.deepEqual(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "approve", headSha });
    assert.deepEqual(gitHub.requestedPaths, [pullRequestPath, reviewsPath, commentsPath]);
  });

  it("matches an Owner's login whatever its case, as GitHub logins ignore case", async () => {
    const approval = codeHostWithReviews([review("MoHasarc", "APPROVED", headSha)]);
    const reimplement = codeHostWithReviews([], [comment("MoHasarc", "/reimplement Start over.")]);

    assert.deepEqual(await approval.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, ["mohasarc"]), { kind: "approve", headSha });
    assert.deepEqual(await reimplement.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, ["MOHASARC"]), { kind: "reimplement", note: "Start over." });
  });

  it("ignores approvals by others than the Owners and approvals of an earlier head", async () => {
    const gitHub = codeHostWithReviews([review("someone-else", "APPROVED", headSha), review("mohasarc", "APPROVED", "head-sha-1"), { user: null, state: "APPROVED", commit_id: headSha }]);

    assert.equal(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), undefined);
  });

  it("follows the Owner's latest verdict on the head, so a later request for changes withdraws an approval", async () => {
    const withdrawn = codeHostWithReviews([review("mohasarc", "APPROVED", headSha), review("mohasarc", "CHANGES_REQUESTED", headSha)]);
    const renewed = codeHostWithReviews([review("mohasarc", "CHANGES_REQUESTED", headSha), review("mohasarc", "APPROVED", headSha), review("mohasarc", "COMMENTED", headSha)]);

    assert.equal(await withdrawn.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), undefined);
    assert.deepEqual(await renewed.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "approve", headSha });
  });

  it("reads no decision without reviews", async () => {
    assert.equal(await codeHostWithReviews([]).codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), undefined);
  });

  it("reads an Owner's /reimplement comment as reimplement, with the rest of the comment as its note", async () => {
    const gitHub = codeHostWithReviews([], [comment("mohasarc", "/reimplement Store kudos per page.\n\nNot globally.")]);

    assert.deepEqual(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reimplement", note: "Store kudos per page.\n\nNot globally." });
  });

  it("reads a bare /reimplement as reimplement with an empty note", async () => {
    const gitHub = codeHostWithReviews([], [comment("mohasarc", "/reimplement")]);

    assert.deepEqual(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reimplement", note: "" });
  });

  it("ignores /reimplement comments by others than the Owners and comments that do not start with the command", async () => {
    const gitHub = codeHostWithReviews(
      [],
      [
        comment("someone-else", "/reimplement Start over."),
        { user: null, body: "/reimplement Start over.", created_at: "2026-12-02T11:00:00Z" },
        comment("mohasarc", "/reimplementation is not a command"),
        comment("mohasarc", "Please /reimplement this."),
        { user: { login: "mohasarc" }, created_at: "2026-12-02T11:00:00Z" },
      ],
    );

    assert.equal(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), undefined);
  });

  it("reads an Owner's /reject comment as reject, with the rest of the comment as its reason", async () => {
    const gitHub = codeHostWithReviews([], [comment("mohasarc", "/reject Kudos belong in the guestbook.\n")]);

    assert.deepEqual(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reject", reason: "Kudos belong in the guestbook." });
  });

  it("reads a bare /reject as reject without a reason", async () => {
    const gitHub = codeHostWithReviews([], [comment("mohasarc", "/reject")]);

    assert.deepEqual(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reject" });
  });

  it("ignores /reject comments by others than the Owners and words that only start like the command", async () => {
    const gitHub = codeHostWithReviews([], [comment("someone-else", "/reject No."), comment("mohasarc", "/rejected is not a command")]);

    assert.equal(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), undefined);
  });

  it("follows the Owner's latest command across /reimplement and /reject comments and approvals", async () => {
    const approval = review("mohasarc", "APPROVED", headSha, "2026-12-02T10:00:00Z");
    const reimplement = comment("mohasarc", "/reimplement Start over.", "2026-12-02T11:00:00Z");
    const reject = comment("mohasarc", "/reject Not needed.", "2026-12-02T12:00:00Z");

    const rejectedLast = codeHostWithReviews([approval], [reimplement, reject]);
    const approvedLast = codeHostWithReviews([review("mohasarc", "APPROVED", headSha, "2026-12-02T13:00:00Z")], [reimplement, reject]);

    assert.deepEqual(await rejectedLast.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reject", reason: "Not needed." });
    assert.deepEqual(await approvedLast.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "approve", headSha });
  });

  it("follows the Owner's latest decision across approvals of the head and /reimplement comments", async () => {
    const approval = review("mohasarc", "APPROVED", headSha, "2026-12-02T10:00:00Z");
    const earlierReimplement = comment("mohasarc", "/reimplement Start over.", "2026-12-02T09:00:00Z");
    const laterReimplement = comment("mohasarc", "/reimplement Start over.", "2026-12-02T11:00:00Z");

    const approvedLast = codeHostWithReviews([approval], [earlierReimplement]);
    const reimplementedLast = codeHostWithReviews([approval], [laterReimplement]);

    assert.deepEqual(await approvedLast.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "approve", headSha });
    assert.deepEqual(await reimplementedLast.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reimplement", note: "Start over." });
  });
});

describe("GitHubCodeHost.readOwnerDecision on a closed PR", () => {
  const pullRequestPath = `/repos/${REPOSITORY}/pulls/${String(PULL_REQUEST_NUMBER)}`;
  const issuePath = `/repos/${REPOSITORY}/issues/${String(PULL_REQUEST_NUMBER)}`;
  const owners = ["mohasarc"];
  const headSha = "head-sha-2";
  const sameRepository = { full_name: REPOSITORY };
  const closedPullRequest = {
    number: PULL_REQUEST_NUMBER,
    html_url: PULL_REQUEST_URL,
    state: "closed",
    merged: false,
    body: "## Why\n",
    head: { ref: BRANCH, sha: headSha, repo: sameRepository },
    base: { repo: sameRepository },
  };

  interface ClosedPullRequestScript {
    readonly closedBy: string;
    readonly merged?: boolean;
    readonly reviews?: readonly unknown[];
    readonly comments?: readonly unknown[];
  }

  function closedBy(script: ClosedPullRequestScript): ScriptedGitHubReads {
    return new ScriptedGitHubReads({
      [pullRequestPath]: { ...closedPullRequest, merged: script.merged ?? false },
      [`${pullRequestPath}/reviews`]: script.reviews ?? [],
      [`${issuePath}/comments`]: script.comments ?? [],
      [issuePath]: { number: PULL_REQUEST_NUMBER, state: "closed", closed_by: { login: script.closedBy } },
    });
  }

  it("reads an Owner's close without merging as reject without a reason, even after an approval", async () => {
    const approval = { user: { login: "mohasarc" }, state: "APPROVED", commit_id: headSha, submitted_at: "2026-12-02T10:00:00Z" };

    assert.deepEqual(await closedBy({ closedBy: "mohasarc" }).codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reject" });
    assert.deepEqual(await closedBy({ closedBy: "mohasarc", reviews: [approval] }).codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reject" });
  });

  it("matches the closing Owner's login whatever its case", async () => {
    assert.deepEqual(await closedBy({ closedBy: "MoHasarc" }).codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), { kind: "reject" });
  });

  it("reads no decision when someone who is not an Owner closed the PR", async () => {
    assert.equal(await closedBy({ closedBy: "someone-else" }).codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), undefined);
  });

  it("follows the Owner's latest /reimplement or /reject over the close, which may be the Factory's own close under the Owner's token", async () => {
    const reimplement = { user: { login: "mohasarc" }, body: "/reimplement Start over.", created_at: "2026-12-02T11:00:00Z" };
    const reject = { user: { login: "mohasarc" }, body: "/reject Not needed.", created_at: "2026-12-02T11:00:00Z" };

    assert.deepEqual(await closedBy({ closedBy: "mohasarc", comments: [reimplement] }).codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), {
      kind: "reimplement",
      note: "Start over.",
    });
    assert.deepEqual(await closedBy({ closedBy: "mohasarc", comments: [reject] }).codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), {
      kind: "reject",
      reason: "Not needed.",
    });
  });

  it("reads no reject from a merged PR, whoever closed it", async () => {
    const gitHub = closedBy({ closedBy: "mohasarc", merged: true });

    assert.equal(await gitHub.codeHost().readOwnerDecision(PULL_REQUEST_NUMBER, owners), undefined);
    assert.ok(!gitHub.requestedPaths.includes(issuePath));
  });
});
