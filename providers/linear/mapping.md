# Linear mapping

How the Thin Factory's terms map onto Linear, the Project's Tracker. `providers/linear/usage.md` says how to read and change them.

## Team

The Project's Issues live in one Linear team. Its key is `tracker.team` in `.thin-factory/config.yml`, for example `KUD`. Issue identifiers are Linear's own, for example `KUD-42`.

## Statuses

Each Thin Factory status is the team's workflow state with exactly that name.

| Thin Factory status | Linear workflow state | State type |
| --- | --- | --- |
| Idea | `Idea` | backlog |
| Backlog | `Backlog` | backlog |
| Todo | `Todo` | unstarted |
| Needs Fix | `Needs Fix` | started |
| In Progress | `In Progress` | started |
| Fixing | `Fixing` | started |
| In Review | `In Review` | started |
| Done | `Done` | completed |
| Canceled | `Canceled` | canceled |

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
