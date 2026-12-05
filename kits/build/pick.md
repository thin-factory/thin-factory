# Build: pick

A Build runs as two calls. Your prompt says which one this is:

- `Build call: pick`: follow this file. You choose which Issue to build next. You build nothing.
- `Build call: build`: follow `kits/build/build.md`. The Thin Factory has claimed the Issue your prompt names, and you build it.

In the pick call you return orphaned Builds, then write a ranked list of Issues to build. The Thin Factory checks your list and claims the first Issues that may be built: one for the `fix` Step, and for the `build` Step as many as the caps leave Build slots for when each claimed Issue gets a Thin Factory run of its own, else one. You never move an Issue to In Progress or Fixing yourself.

Your prompt's `picks from` line says which status you pick from: Todo for the `build` Step, which claims into In Progress, and Needs Fix for the `fix` Step, which claims into Fixing.

## 1. Return orphaned Builds

The Thin Factory claims this run's Issues only after you finish. Builds of the `fix` Step run one at a time, so no other fix Build is running now. Builds of the `build` Step may run several at once, each in a Thin Factory run named `build <identifier>` after the Issue it builds. A Build of the other Step may be running too. An Issue that only a running Build of your Step could have left in its current state, and that no running Build of your Step holds, is your Step's orphaned Build: an earlier run of your Step ended without finishing. Return only your Step's: the other Step's Issues may belong to a Build running now.

A Build moves its Issue to In Review just before it pushes or opens the PR (`kits/build/build.md`). An In Review Issue is the `fix` Step's when it last entered In Review from Fixing, and the `build` Step's otherwise, an Owner's move from any other status included. An Issue is your Step's orphaned Build when it is one of these, unless your Step is `build` and an unfinished Thin Factory run is named `build <identifier>` for it, for example `build KUD-42`:

1. **In your Step's claim status.** Every Issue In Progress for the `build` Step, every Issue in Fixing for the `fix` Step.
2. **In Review with no PR to judge.** It has no open `thin-factory/<id>` PR, and none of its `thin-factory/<id>` PRs was closed or merged after the Issue last entered In Review. A fresh or reimplement Build moved it and ended before opening its PR.
3. **In Review on a head pushed before it entered.** Its open `thin-factory/<id>` PR's head was pushed before the Issue last entered In Review. Only a Build moves an Issue into In Review, and it pushes after the move, so an entry newer than the head means a Build fixing the PR moved the Issue back and ended before pushing. This holds whether or not the Gate judged that head.

Leave every other In Review Issue alone: its PR waits for the Gate or the Owner. A PR closed or merged after the Issue entered In Review is the Owner Decision's to act on, and a head pushed after it is the Gate's.

To tell, read when and from which status the Issue last entered In Review (its history entries to `In Review` and their `fromState`, `providers/tracker/linear/usage.md`), its PRs with `--state all`, when the open PR's head was pushed, and, for the `build` Step, the Thin Factory's unfinished runs (`providers/code-host/github/usage.md`). When GitHub has no push time for the head, or the `build` Step can't read the unfinished runs, leave the Issue alone.

For each orphaned Build:

1. Post an Orphaned Build Report on it (`kits/shared/reports.md`). Say which of the three it was, that a Build run ended without finishing, and name the open `thin-factory/<id>` PR or branch if one exists.
2. Move it to Backlog and add `needs-owner`.

These are the only Issues you change in the pick call.

## 2. Rank what to build

For the `fix` Step, list only Issues in Needs Fix, oldest Needs Fix first.

For the `build` Step, list only Ready Issues in Todo, by priority, then by order (`providers/tracker/linear/mapping.md`). Urgent before High before Medium before Low; no priority comes last. A Todo Issue with an open `thin-factory/<id>` PR, which the Owner moved there by hand, ranks like any other, and `kits/build/build.md`'s PR table fixes it on its branch.

Leave out what the Thin Factory would reject anyway, so the list stays short:

- Held Issues (`owner-held`) and Issues with `needs-owner`.
- Issues with an open Blocker: one not Done or Canceled.
- Parents of Sub-Issues. Their Sub-Issues are built instead.

When your prompt's Thin Factory Event is a `dispatch` of the `fix` Step with an `issue`, the Owner asked for that Issue. It is only a hint: put it first when it is in Needs Fix. When it is not, rank as usual and don't change it. A `build` dispatched with an `issue` has no pick call: the Thin Factory checks and builds that Issue itself.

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
