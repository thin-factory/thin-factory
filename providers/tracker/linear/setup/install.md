# Linear setup for Install

Install follows this doc when the Project's Tracker is Linear (`kits/install/install.md`).

## Before you start

- `LINEAR_API_KEY` is in your environment, and Linear answers `viewer { id name }` with it (`providers/tracker/linear/usage.md`). The key belongs to the Thin Factory's own Linear user, never to an Owner, because the Thin Factory tells its own changes from the Owner's by that user (`providers/tracker/linear/mapping.md`). When it is missing, the Owner creates a Linear user for the Thin Factory, creates an API key as that user, exports it as `LINEAR_API_KEY` in the shell they start you from, and starts you again.

## Inspect

- **Linear projects**: every Linear project the key sees, with its teams (`providers/tracker/linear/usage.md`).

## Ask

1. The Linear project the Thin Factory works in. Offer the projects you found.

## Config value

`tracker: { provider: linear, project: <the project's slug ID> }`, for example `project: 1a2b3c4d5e6f`.

## Set up

For each team of the Linear project `tracker.project`, with the reads and writes in `providers/tracker/linear/usage.md`:

1. Set up each row of the Statuses table in `providers/tracker/linear/mapping.md`. Create each status the team lacks with the name, state type and color it lists, and a `position` in its order. Set the color and `position` of a listed state whose own differ. When a state has the right name and another type, tell the Owner to change its type in Linear. Name the team's other states to the Owner: the Thin Factory ignores Issues in them.
2. Create each Thin Factory label that exists neither as a team label nor as a workspace label, as a team label: `owner-held`, `needs-owner`, `type:bug`, `type:feature`, `type:design`, `type:seo`, `type:content`, `type:chore`, `source:owner`, `source:self-improvement`, `source:discovery` and `source:other`.
3. Read each team's pull request automations. When any of them moves an Issue, ask the Owner to turn them off in Linear's team settings, under the workflow's pull request automations, then read them again. They would move Issues that the Thin Factory moves itself.

## Tokens

Linear adds no repository and no permission to the Thin Factory identities' GitHub tokens.

## Secrets

- `LINEAR_API_KEY`: store it yourself from your environment.
