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
3. Whether every new Issue of the Issues repository should join the Project automatically. It matters for Triage: an Issue that isn't on the Project never reaches it.

## Config value

`tracker: { provider: github, project: <org>/<n> }`, for example `project: acme/7`. Add `repository: <owner>/<repo>` only when the Issues live in another repository than `code_host.repository`.

## Set up

For the Project `tracker.project`, with the reads and the Project setup in `providers/tracker/github/usage.md`:

1. Set up the `Status` field from the Statuses table in `providers/tracker/github/mapping.md`. Add each option it lacks with the color and description listed, and put the listed options in the table's order. Send every existing option with its `id`, the listed ones first, then every other one: keep them, and name them to the Owner as options the Thin Factory ignores.
2. Set up the `Priority` field the same way from `providers/tracker/github/mapping.md`, under Priority and order. When the Project has no `Priority` field, create it.
3. Create each Thin Factory label the Issues repository lacks: `owner-held`, `needs-owner`, `type:bug`, `type:feature`, `type:design`, `type:seo`, `type:content`, `type:chore`, `source:owner`, `source:self-improvement`, `source:discovery` and `source:other`.
4. Read the Project's workflows. Two of them matter: "Auto-add to project" and "Item added to project", and "Item reopened" must not put an Issue in a Status the Thin Factory picks from. GitHub's API can't change a Project's workflows, so the Owner does it in the UI at `https://github.com/orgs/<org>/projects/<n>/workflows`, and you guide them.
   - **The Owner said yes** (Ask 3): walk the Owner through it one step at a time, waiting after each.
     1. Open "Auto-add to project", set the repository to the Issues repository and the filter to `is:issue`, and enable the workflow.
     2. Open "Item added to project", set its Status to Backlog, and enable the workflow.
     3. Read the Project's workflows again and confirm that both are enabled. Name any that isn't, and ask the Owner to fix it.

     Say why the Status is Backlog and not Idea: Triage never touches Idea (`kits/triage/triage.md`), so an Issue added as Idea would wait for the Owner to promote it, and create-and-forget would not work.
   - **The Owner said no**: tell the Owner that a new Issue reaches Triage only once someone adds it to the Project with a Status.
   - **"Item added to project" or "Item reopened" is enabled** and the Owner doesn't want it to set Backlog: ask the Owner to turn it off, or to set it to Idea or Backlog, and to tell you which. GitHub doesn't say which Status a workflow sets. Either would put a new or reopened Issue in a Status the Thin Factory picks from. "Item closed" and "Pull request merged" may stay on.
   - **Whenever "Item added to project" sets Backlog or Idea**, write the Owner's answer into the Doctor Overlay `.thin-factory/steps/doctor.md`, for example `The Owner set "Item added to project" to Backlog.`, so Doctor's Automations check passes (`providers/tracker/github/setup/doctor.md`). Do the same for "Item reopened".

Leave the Issues already on the Project as they are.

## Tokens

Each Thin Factory identity's token also needs, on top of the Token roles in `providers/code-host/github/usage.md`:

- the Issues repository in its repository selection, when it isn't `code_host.repository`
- Issues read and write on the Issues repository
- the organization permission Projects read and write

Both tokens move Issues: the Gate moves them to Needs Fix with the Reviewer's. Doctor, at Install's end, checks that each token can write `Status` (`providers/tracker/github/setup/doctor.md`, Tokens reach the Project).

## Secrets

None. Steps reach GitHub Issues and the Project with the Step's `GH_TOKEN`.
