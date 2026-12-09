# Linear mapping

How the Thin Factory's terms map onto Linear, the Project's Tracker. `providers/tracker/linear/usage.md` says how to read and change them.

## Linear project

The Project's Issues are the Issues of one Linear project, whatever their team. It is `tracker.project` in `.thin-factory/config.yml`: the slug ID, the last part of the Linear project's URL, for example `1a2b3c4d5e6f` for `https://linear.app/acme/project/wall-1a2b3c4d5e6f`. Ignore Issues outside it. Issue identifiers are Linear's own and carry their team's key, for example `KUD-42`. An Issue's reference in a PR title is its identifier in parentheses, for example `(KUD-42)`.

## Statuses

Each Thin Factory status is, in each team that has Issues in the Linear project, the team's workflow state with exactly that name, state type and color, in this order.

| Order | Thin Factory status | Linear workflow state | State type | Color |
| --- | --- | --- | --- | --- |
| 1 | Idea | `Idea` | backlog | `#bec2c8` |
| 2 | Backlog | `Backlog` | backlog | `#bec2c8` |
| 3 | Todo | `Todo` | unstarted | `#e2e2e2` |
| 4 | Needs Fix | `Needs Fix` | started | `#eb5757` |
| 5 | In Progress | `In Progress` | started | `#f2c94c` |
| 6 | Fixing | `Fixing` | started | `#f2994a` |
| 7 | In Review | `In Review` | started | `#4ea7fc` |
| 8 | Done | `Done` | completed | `#5e6ad2` |
| 9 | Canceled | `Canceled` | canceled | `#95a2b3` |

- **Order** is relative. A state's `position` sits between those of its neighbours in the table, and other states of the team may sit in between. Linear fills a started state's circle by its position among the started states, so the order sets the icons.
- **Statuses the guards read by name** (`src/guards/pick-guard.ts`, `src/guards/caps-snapshot-reader.ts`, `src/step-run/gate-step-runner.ts`): a Build picks only from Todo and claims into In Progress, a Fix Build picks only from Needs Fix and claims into Fixing, `max_building` counts only Issues In Progress, `max_builds_per_day` counts only moves into In Progress, `max_fixing` counts Issues in Fixing, `max_fix_builds_per_day` counts moves into Fixing, `max_in_review` counts In Review and In Progress for a Build, and the Gate judges only a PR whose Issue is In Review. A misnamed state yields no pick, a count of 0, or a skipped Gate, without any error.

Ignore Issues in any other workflow state.

## Labels

Each Thin Factory label is the Linear label with exactly that name: `owner-held`, `needs-owner`, `type:<t>` and `source:<s>`. Look for a team label first, then a workspace label. When neither exists, leave the label out. Doctor reports missing labels.

- **Held Issue**: carries `owner-held`.
- **needs-owner**: the Thin Factory gave up and the Owner must look.

## Blockers and Sub-Issues

- **Blocker**: an issue relation of type `blocks`. On the blocked Issue it is listed under `inverseRelations`, and its `issue` is the Blocker.
- A Blocker is open unless its state type is `completed` or `canceled`.
- **Sub-Issue**: a child Issue. The parent is `parent`, and the Sub-Issues are `children`.

## Priority and order

- **Priority**: Linear's `priority`. 1 is Urgent, 2 High, 3 Medium, 4 Low. 0 means no priority, so the field is empty.
- **Order**: Linear's `sortOrder`. A lower value comes first.

## Owners and the Thin Factory

- The Thin Factory acts in Linear as the user who owns `LINEAR_API_KEY`: the `viewer`.
- A change whose history entry names another user as `actor` was made by the Owner.
- A history entry with no `actor` was made by a Linear automation. Skip it, and judge the field by the entry before it.
- Linear keeps no history of `sortOrder`. Treat an Issue's place as Owner-set, unless the Thin Factory created the Issue and no other user has changed it since.

## Comments

Reports and Status Lines are comments on the Issue.
