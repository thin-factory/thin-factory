# GitHub Issues setup for Install

Install follows this doc when the Project's Tracker is GitHub Issues (`kits/install/install.md`).

## Before you start

- The Owner's GitHub Project already exists: Install never creates one. Ask for its URL when you can't tell which it is.
- An organization owns it: its URL is `https://github.com/orgs/<org>/projects/<n>`. A Project of a personal account (`https://github.com/users/<login>/projects/<n>`) can't be the Tracker, because the Thin Factory identities' fine-grained tokens can't reach it (`docs/known-limits.md`). The Owner moves the Issues to a Project of the organization that owns the Project repository, and starts you again.
- The organization that owns the Project also owns the Project repository and, when they differ, the Issues repository. Each fine-grained token has one organization as its resource owner.
- Your `gh` login has the `project` scope: `gh auth status` lists it. Otherwise the Owner runs `gh auth refresh --scopes project` and starts you again.

## Inspect

- **The organization's Projects**: the open Projects of the organization that owns the Project repository (`providers/tracker/github/usage.md`).
- **Issues in the code repository**: `gh repo view --json hasIssuesEnabled` from the Project root.

## Ask

1. The GitHub Project the Thin Factory works in. Offer the Projects you found, as `<org>/<n>`.
2. Whether the Issues live in the Project repository. When they don't, which repository of the same organization holds them.

## Config value

`tracker: { provider: github, project: <org>/<n> }`, for example `project: acme/7`. Add `repository: <owner>/<repo>` only when the Issues live in another repository than `code_host.repository`.

## Set up

For the Project `tracker.project`, with the reads and the Project setup in `providers/tracker/github/usage.md`:

1. Set up the `Status` field from the Statuses table in `providers/tracker/github/mapping.md`. Add each option it lacks with the color and description listed, and put the listed options in the table's order. Send every existing option with its `id`, the listed ones first, then every other one: keep them, and name them to the Owner as options the Thin Factory ignores.
2. Set up the `Priority` field the same way from `providers/tracker/github/mapping.md`, under Priority and order. When the Project has no `Priority` field, create it.
3. Create each Thin Factory label the Issues repository lacks: `owner-held`, `needs-owner`, `type:bug`, `type:feature`, `type:design`, `type:seo`, `type:content`, `type:chore`, `source:owner`, `source:self-improvement`, `source:discovery` and `source:other`.
4. Read the Project's workflows. When "Item added" or "Item reopened" is enabled, ask the Owner to turn it off, or to set it to Idea or Backlog, at `https://github.com/orgs/<org>/projects/<n>/workflows`, and to tell you which. GitHub doesn't say which Status a workflow sets. Either would put a new or reopened Issue in a Status the Thin Factory picks from. "Item closed" and "Pull request merged" may stay on.

Leave the Issues already on the Project as they are.

## Tokens

Each Thin Factory identity's token also needs, on top of the Token roles in `providers/code-host/github/usage.md`:

- the Issues repository in its repository selection, when it isn't `code_host.repository`
- Issues read and write on the Issues repository
- the organization permission Projects read and write

Both tokens move Issues: the Gate moves them to Needs Fix with the Reviewer's. Doctor, at Install's end, checks that each token can write `Status` (`providers/tracker/github/setup/doctor.md`, Tokens reach the Project).

## Secrets

None. Steps reach GitHub Issues and the Project with the Step's `GH_TOKEN`.
