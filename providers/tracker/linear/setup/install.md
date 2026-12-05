# Set up Linear

For the team `tracker.team`, with the reads and writes in `providers/tracker/linear/usage.md`:

1. Set up each row of the Statuses table in `providers/tracker/linear/mapping.md`. Create each status the team lacks with the name, state type and color it lists, and a `position` in its order. Set the color and `position` of a listed state whose own differ. When a state has the right name and another type, tell the Owner to change its type in Linear. Name the team's other states to the Owner: the Thin Factory ignores Issues in them.
2. Create each Thin Factory label that exists neither as a team label nor as a workspace label, as a team label: `owner-held`, `needs-owner`, `type:bug`, `type:feature`, `type:design`, `type:seo`, `type:content`, `type:chore`, `source:owner`, `source:self-improvement`, `source:discovery` and `source:other`.
3. Read the team's pull request automations. When any of them moves an Issue, ask the Owner to turn them off in Linear's team settings, under the workflow's pull request automations, then read them again. They would move Issues that the Thin Factory moves itself.
