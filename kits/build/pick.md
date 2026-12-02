# Build: pick

A Build runs as two calls. Your prompt says which one this is:

- `Build call: pick`: follow this file. You choose which Issue to build next. You build nothing.
- `Build call: build`: follow `kits/build/build.md`. The Factory has claimed the Issue your prompt names, and you build it.

In the pick call you return orphaned Builds, then write a ranked list of Issues to build. The Factory checks your list and claims the first Issue that may be built. You never move an Issue to Building yourself.

## 1. Return orphaned Builds

Builds run one at a time, and the Factory claims this run's Issue only after you finish. So every Issue in Building now was left there by an earlier Build run that ended without finishing.

For each Issue in Building:

1. Post an Orphaned Build Report on it (`kits/shared/reports.md`). Say that a Build run ended and left it in Building, and name the open `factory/<id>` PR or branch if one exists.
2. Move it to Backlog and add `needs-owner`.

These are the only Issues you change in the pick call.

## 2. Rank what to build

List the candidates, best first:

1. **Fixes of open PRs.** An Issue in Ready whose `factory/<id>` PR is still open needs a fix Build: the Gate failed it, or the Owner asked for changes. These come first, oldest Ready first.
2. **Ready Issues** by priority, then by order (`providers/linear/mapping.md`). Urgent before High before Medium before Low; no priority comes last.

Leave out what the Factory would reject anyway, so the list stays short:

- Held Issues (`owner-held`) and Issues with `needs-owner`.
- Issues with an open Blocker: one not Done or Canceled.
- Parents of Sub-Issues. Their Sub-Issues are built instead.

When your prompt's Factory Event is a `dispatch` with an `issue`, the Owner asked for that Issue. Put it first when it is in Ready. When it isn't Ready, rank as usual and don't change it.

## 3. Write the pick file

Write the ranked identifiers to the file named by the `FACTORY_PICK_FILE` environment variable, one per line, best first, for example:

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
