# GitHub Issues checks for Doctor

Doctor follows this doc when the Project's Tracker is GitHub Issues (`kits/doctor/doctor.md`).

## Required settings

- `tracker.project`: the organization's login and the number of the GitHub Project the Thin Factory works in, for example `acme/7`. Builds, Fix Builds, the Gate and the Owner Decision refuse to run without it.
- `tracker.repository` or `code_host.repository`: the repository the Issues live in.

## Secrets

None. Steps reach GitHub Issues and the Project with the Step's `GH_TOKEN`.

## Checks

Read with your own `gh` login, which needs the `project` scope, and change fields with it (`providers/tracker/github/usage.md`, Project setup). When GitHub doesn't answer at all, every check below is `✗ unreachable → check the network and GitHub's status, then run Doctor again`, and the other sections still run. A token's value is checked only when your environment holds it under its secret's name, as in the GitHub section of `kits/doctor/doctor.md`.

| Check | Probe | When it fails |
| --- | --- | --- |
| Project reachable | The Project `tracker.project` answers, the organization that owns `code_host.repository` owns it, and the Issues repository exists with Issues enabled (`gh repo view <owner>/<repo> --json hasIssuesEnabled`) | `✗` naming what failed: fix `tracker.project` or `tracker.repository`, or turn Issues on in the repository's settings |
| Tokens reach the Project | With each of `THIN_FACTORY_BUILDER_TOKEN` and `THIN_FACTORY_REVIEWER_TOKEN` as `GH_TOKEN`: the Project's `Status` field and an Issue of the Issues repository answer, and two write probes are refused for the right reason. `Status` write: `updateProjectV2ItemFieldValue` on any item of the Project with `singleSelectOptionId` set to `thin-factory-doctor-probe`, which no option has, so nothing changes; a token with Projects write gets an error about the option, one without gets `FORBIDDEN` or "Resource not accessible". Issues write: `gh api -X POST repos/<owner>/<repo>/labels -f name=` gives `422` for a token with Issues write, and `403` or `404` without | `✗` naming the token and the failed call: a new token with the permissions under Tokens in `providers/tracker/github/setup/install.md`. On a Project with no item, the `Status` write probe is `✗ not verified → add an Issue to the Project, then run Doctor again` |
| Status options | The `Status` field has an option for each row of the Statuses table in `providers/tracker/github/mapping.md`, named exactly as it lists, with its color, and in its order. The statuses the guards read by name matter most: a misnamed one yields no pick and a count of 0 without any error | add the missing ones and set the order and colors, sending every option with its `id`: `↻ fixed`. Name the other options as ignored |
| Priority options | The same for the `Priority` field and its options in `providers/tracker/github/mapping.md` | create the field or add, reorder and recolor its options the same way: `↻ fixed` |
| Labels | Each Thin Factory label exists in the Issues repository: `owner-held`, `needs-owner`, `type:bug`, `type:feature`, `type:design`, `type:seo`, `type:content`, `type:chore`, `source:owner`, `source:self-improvement`, `source:discovery`, `source:other` | create each missing one: `↻ fixed` |
| Automations | Neither "Item added" nor "Item reopened" is enabled among the Project's workflows, unless the Doctor Overlay says the Owner set it to Idea or Backlog. And no Issue now in Todo or Needs Fix entered it by a `Status` change marked `wasAutomated` (Status history) | `✗` for an enabled one: confirm it sets Idea or Backlog, and note that in the Doctor Overlay, or turn it off at `https://github.com/orgs/<org>/projects/<n>/workflows`. `✗` naming each Issue an automation moved, and the workflow that did |
| Open and closed agree with Status | Every Issue of the Issues repository on the Project is closed when its `Status` is Done or Canceled, and open otherwise (`providers/tracker/github/mapping.md`, Open and closed) | `✗` listing each Issue with its state and `Status`: the Owner reopens or closes it, or sets its `Status`. Never repair it |
| Guard queries answer | The caps' own queries run against this Project without `errors`: send `providers/tracker/github/guard-queries/project-items.graphql` with `organization` and `number` from `tracker.project` and `first` 1, and `providers/tracker/github/guard-queries/status-moves-since.graphql` with the same, `historyFirst` 1 and `since` today's 00:00 UTC, each with `gh api graphql -F query=@<file>` | `✗` quoting the first error |
