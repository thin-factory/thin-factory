# GitHub Issues mapping

How the Thin Factory's terms map onto GitHub Issues and a GitHub Project, the Project's Tracker. `providers/tracker/github/usage.md` says how to read and change them.

## Project

The Project's Issues sit on one GitHub Project owned by an organization: `tracker.project` in `.thin-factory/config.yml`, the organization's login and the Project number from its URL, for example `acme/7` for `https://github.com/orgs/acme/projects/7`. A Project owned by a personal account can't be the Tracker: the Thin Factory identities' fine-grained tokens can't reach it.

## Issues repository

The Issues live in one repository: `tracker.repository`, or `code_host.repository` when it is left out. Ignore every other item on the Project: Issues of other repositories, pull requests, draft items and archived items. An archived Issue is off the Project.

- **Identifier**: the Issue number, for example `42`. It names Issue 42 of the Issues repository, also for the Owner Decision and for `--issue 42`. Never `#42`.
- **Reference in a PR title**: `(#42)` when the Issues live in `code_host.repository`, otherwise `(<tracker.repository>#42)`, for example `(acme/issues#42)`.

## Statuses

Each Thin Factory status is the option with exactly that name of the Project's single-select field `Status`, in this order. Create a missing option with the color and the description listed.

| Order | Thin Factory status | `Status` option | Color | Description |
| --- | --- | --- | --- | --- |
| 1 | Idea | `Idea` | `GRAY` | Not yet shaped |
| 2 | Backlog | `Backlog` | `GRAY` | Shaped, not yet Ready |
| 3 | Todo | `Todo` | `GRAY` | Ready for a Build |
| 4 | Needs Fix | `Needs Fix` | `RED` | Waiting for a Fix Build |
| 5 | In Progress | `In Progress` | `YELLOW` | A Build is running |
| 6 | Fixing | `Fixing` | `ORANGE` | A Fix Build is running |
| 7 | In Review | `In Review` | `BLUE` | A PR waits for the Gate or the Owner |
| 8 | Done | `Done` | `PURPLE` | Merged or finished |
| 9 | Canceled | `Canceled` | `GRAY` | Not planned |

- **Order** is relative: other options may sit in between.
- **An item with no `Status` value** has no Thin Factory status. Treat it like an Issue in another state.
- **Statuses the guards read by name** (`src/guards/pick-guard.ts`, `src/guards/caps-snapshot-reader.ts`, `src/step-run/gate-step-runner.ts`): a Build picks only from Todo and claims into In Progress, a Fix Build picks only from Needs Fix and claims into Fixing, `max_building` counts only Issues In Progress, `max_builds_per_day` counts only moves into In Progress, `max_fixing` counts Issues in Fixing, `max_fix_builds_per_day` counts moves into Fixing, `max_in_review` counts In Review and In Progress for a Build, and the Gate judges only a PR whose Issue is In Review. A misnamed option yields no pick, a count of 0, or a skipped Gate, without any error.

Ignore Issues in any other option.

## Open and closed

An Issue's `Status` is the truth, and its open or closed state follows it:

| `Status` | Issue |
| --- | --- |
| Done | closed as completed |
| Canceled | closed as not planned |
| any other | open |

When you move an Issue into Done, close it as completed. Into Canceled, close it as not planned. Out of either, reopen it. An Issue closed or reopened by hand whose `Status` says otherwise is a Doctor finding: never repair it from the open or closed state, and never let that state win over `Status`.

A merge must never close an Issue: GitHub closes an Issue that a merged PR names with a closing keyword, which would skip the Owner Decision and leave `Status` disagreeing (`providers/code-host/github/mapping.md`, No closing keyword).

## Labels

Each Thin Factory label is the label with exactly that name in the Issues repository: `owner-held`, `needs-owner`, `type:<t>` and `source:<s>`. When it doesn't exist, leave the label out. Doctor reports missing labels.

- **Held Issue**: carries `owner-held`.
- **needs-owner**: the Thin Factory gave up and the Owner must look.

## Blockers and Sub-Issues

- **Blocker**: an Issue the Issue is blocked by: its `blockedBy`. A Blocker is open unless it is closed. A Blocker in another repository is named `<owner>/<repo>#<number>`, for example `acme/other#57`.
- **Sub-Issue**: a native sub-issue. The parent is `parent`, and the Sub-Issues are `subIssues`.

## Priority and order

- **Priority**: the option of the Project's single-select field `Priority`, in this order: `Urgent` (`RED`), `High` (`ORANGE`), `Medium` (`YELLOW`), `Low` (`GRAY`). No value means no priority.
- **Order**: the item's position on the Project, read with the items ordered by `POSITION`. An earlier item comes first. When the position can't be read, the lower Issue number comes first.

## Owners and the Thin Factory

- The Thin Factory acts as its Builder and Reviewer identities: `identities.builder` and `identities.reviewer`, whose token is `GH_TOKEN` in a Step run.
- A change whose `actor` is a login in `owners` was made by the Owner.
- A `Status` change marked `wasAutomated`, or made by any other actor, was made by an automation. Skip it, and judge the field by the entry before it.
- GitHub keeps no history of `Priority` or of an item's position. Treat both as Owner-set, unless the Thin Factory created the Issue and the field value's `creator` is a Thin Factory identity.

## Comments

Reports and Status Lines are comments on the Issue.
