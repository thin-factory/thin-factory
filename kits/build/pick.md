# Build: pick

A Build runs as two calls. Your prompt says which one this is:

- `Build call: pick`: follow this file. You choose which Issue to build next. You build nothing.
- `Build call: build`: follow `kits/build/build.md`. The Thin Factory has claimed the Issue your prompt names, and you build it.

In the pick call you return orphaned Builds, then write a ranked list of Issues to build. The Thin Factory checks your list and claims the first Issue that may be built. You never move an Issue to In Progress or Fixing yourself.

Your prompt's `picks from` line says which status you pick from: Todo for the `build` Step, Needs Fix for the `fix` Step. The `fix` Step claims into Fixing. The `build` Step still ranks fixes of open PRs too (§2).

## 1. Return orphaned Builds

Builds run one at a time, and the Thin Factory claims this run's Issue only after you finish. So no Build is running now, and an Issue that only a running Build could have left in its current state is an orphaned Build: an earlier Build run ended without finishing.

A Build moves its Issue to In Review just before it pushes or opens the PR (`kits/build/build.md`). An Issue is an orphaned Build when it is:

1. **In Progress or Fixing.** Every Issue in either now is one.
2. **In Review with no PR to judge.** It has no open `thin-factory/<id>` PR, and none of its `thin-factory/<id>` PRs was closed or merged after the Issue last entered In Review. A fresh or reimplement Build moved it and ended before opening its PR.
3. **In Review on a head pushed before it entered.** Its open `thin-factory/<id>` PR's head was pushed before the Issue last entered In Review. Only a Build moves an Issue into In Review, and it pushes after the move, so an entry newer than the head means a fix Build moved the Issue back and ended before pushing. This holds whether or not the Gate judged that head.

Leave every other In Review Issue alone: its PR waits for the Gate or the Owner. A PR closed or merged after the Issue entered In Review is the Owner Decision's to act on, and a head pushed after it is the Gate's.

To tell, read when the Issue last entered In Review (its history entries to `In Review`, `providers/linear/usage.md`), its PRs with `--state all`, and when the open PR's head was pushed (`providers/github/usage.md`). When GitHub has no push time for the head, leave the Issue alone.

For each orphaned Build:

1. Post an Orphaned Build Report on it (`kits/shared/reports.md`). Say which of the three it was, that a Build run ended without finishing, and name the open `thin-factory/<id>` PR or branch if one exists.
2. Move it to Backlog and add `needs-owner`.

These are the only Issues you change in the pick call.

## 2. Rank what to build

For the `fix` Step, list only Issues in Needs Fix, oldest Needs Fix first.

For the `build` Step, list the candidates, best first:

1. **Fixes of open PRs.** An Issue in Needs Fix whose `thin-factory/<id>` PR is still open needs a fix Build: the Gate failed it, or the Owner asked for changes or moved it there by hand. These come first, oldest Needs Fix first. An Issue in Needs Fix with no open PR ranks with the Ready Issues below, and `kits/build/build.md`'s PR table builds it fresh or reimplements it.
2. **Ready Issues** in Todo by priority, then by order (`providers/linear/mapping.md`). Urgent before High before Medium before Low; no priority comes last.

Leave out what the Thin Factory would reject anyway, so the list stays short:

- Held Issues (`owner-held`) and Issues with `needs-owner`.
- Issues with an open Blocker: one not Done or Canceled.
- Parents of Sub-Issues. Their Sub-Issues are built instead.

When your prompt's Thin Factory Event is a `dispatch` with an `issue`, the Owner asked for that Issue. It is only a hint: put it first when it is in a status your Step picks from (Todo or Needs Fix for the `build` Step, Needs Fix for the `fix` Step). When it is not, rank as usual and don't change it.

## 3. Write the pick file

Write the ranked identifiers to the file named by the `THIN_FACTORY_PICK_FILE` environment variable, one per line, best first, for example:

```text
KUD-42
KUD-17
```

Use identifiers exactly as the Tracker shows them, from the Project's team. List at most ten.

When nothing is worth building, write nothing, or leave the file empty. The Build then idles. That is a normal outcome, not a failure.

## Never in the pick call

- Change any Issue except the orphaned Builds in step 1.
- Create a branch, push, or open or comment on a PR.
- Write a Status Line. The build call writes it once the Issue is claimed.
