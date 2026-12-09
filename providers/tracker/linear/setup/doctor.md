# Linear checks for Doctor

Doctor follows this doc when the Project's Tracker is Linear (`kits/doctor/doctor.md`).

## Required settings

- `tracker.project`: the slug ID of the Linear project the Thin Factory works in. Builds, Fix Builds, the Gate and the Owner Decision refuse to run without it.

## Secrets

- `LINEAR_API_KEY`: the Thin Factory's own Linear user's API key.

## Checks

Use `LINEAR_API_KEY` from your environment (`providers/tracker/linear/usage.md`). When Linear doesn't answer at all, every check below is `✗ unreachable → check the network and Linear's status, then run Doctor again`, and the other sections still run.

| Check | Probe | When it fails |
| --- | --- | --- |
| Linear key valid | `viewer { id name }` answers, and the Linear project with slug ID `tracker.project` exists | `✗` when `LINEAR_API_KEY` is unset or refused: create a Linear API key for the Thin Factory's Linear user and export it, and store it as the GitHub secret `LINEAR_API_KEY` |
| Statuses | Each team of the Linear project has a workflow state for each row of the Statuses table in `providers/tracker/linear/mapping.md`, named exactly as it lists, with its state type and color, and in its order: each state's `position` lies between those of its neighbours in the table. The statuses the guards read by name, per `providers/tracker/linear/mapping.md`, matter most: a misnamed one yields no pick and a count of 0 without any error | create each missing one with its type, color and position, and set the color or position of a state that differs (`providers/tracker/linear/usage.md`): `↻ fixed`. A state with the right name but the wrong type is `✗`: the Owner changes it in Linear |
| Labels | Each Thin Factory label exists as a team or workspace label: `owner-held`, `needs-owner`, `type:bug`, `type:feature`, `type:design`, `type:seo`, `type:content`, `type:chore`, `source:owner`, `source:self-improvement`, `source:discovery`, `source:other` | create each missing one as a team label: `↻ fixed` |
| Pull request automations off | Each team's pull request automations move no Issue: none of its `gitAutomationStates` has a `state` | `✗`: turn them off in Linear's team settings, under the workflow's pull request automations. They would move Issues the Thin Factory moves |
| Guard queries answer | The caps' and the claim's own queries run against this Linear project without `errors`: send `providers/tracker/linear/guard-queries/issues-by-status.graphql` with `status` the status `max_in_review` counts and `first` 1, and `providers/tracker/linear/guard-queries/issue-team-states.graphql` with `issueId` an Issue of the Linear project and `name` each status a Build claims into, both per `providers/tracker/linear/mapping.md` | `✗` quoting the first error |
