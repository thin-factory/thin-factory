# Agent jobs hold no Provider secrets

A step that runs a Harness is split into GitHub Actions jobs. Provider jobs hold the Linear key and the GitHub token and perform every Provider write through the CLI. The agent job holds only the Harness credential and a read-only `GITHUB_TOKEN`, runs the agent, and hands its result to the next Provider job as an artifact: the produced branch as a git bundle plus the agent's report, including the Decision Brief. The Provider job trusts only what it can check: it takes the Issue from the earlier Provider job's outputs, accepts only the branch the CLI named, and validates the report before any write.

The agent runs with full permissions as the job's user, and it reads untrusted text (Issue descriptions, Project content), so a prompt injection or a plain mistake can make it act against the Project. Inside one job, hiding secrets from the agent's environment is not a boundary: the agent can read `/proc/<pid>/environ` of the CLI, read the runner's memory through passwordless `sudo` on hosted runners, or leave a process behind for a later step. A separate job runs on a fresh runner that never receives the Provider secrets.

The split holds only with these rules, because the agent's branch is pushed into the Project and the agent job still holds Actions tokens:

- The Provider secrets live in a GitHub Environment named `factory`, whose deployment branches are limited to the default branch, never in repository secrets. Only Provider jobs name it. A workflow the agent adds or changes on its `factory/*` branch cannot read them.
- `FACTORY_GITHUB_TOKEN` has no permission to write workflows (a fine-grained token without Workflows write, or an App without `workflows: write`), so GitHub refuses a push that touches `.github/workflows/`.
- Provider jobs use no Actions cache. The agent job holds the runtime token that artifacts need, and with it can write cache entries for the default branch that any workflow restoring that cache would run.

What an agent can still do: produce a bad branch, title or Decision Brief for its own Issue, which still needs the Gate and an Owner Decision before it merges; run its code in any Project workflow that triggers on `factory/*` pushes or PRs, with whatever secrets that workflow reads; poison the default branch's Actions cache for Project workflows that use it; and use the Harness credential and the read-only `GITHUB_TOKEN` it was given.

## Considered Options

- **One job, accepted risk**: keep the agent and the Provider writes in one job, narrow the agent's environment, require a fine-grained `FACTORY_GITHUB_TOKEN` scoped to the Project, and list the residual in the Decision Brief. Fewer jobs, but a determined agent still reaches the Linear key and the token, which can write to every Issue of the team and push to any branch the token allows.
