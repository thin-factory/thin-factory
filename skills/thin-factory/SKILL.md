---
name: thin-factory
description: The Thin Factory in this Project. Use when the Owner asks to install the thin factory, run the thin factory doctor, upgrade the thin factory, or run a Thin Factory Step (Triage, Build, Gate, Owner Decision) by hand.
---

# Thin Factory

The Thin Factory (`mohasarc/thin-factory`) runs this Project's Main Loop from GitHub Actions: Triage, Build, Gate and the Owner Decision. This skill is how the Owner's own agent reaches it. It keeps a Thin Factory checkout, runs the Owner-run Steps with the Owner, and runs a Main Loop Step by hand.

## The Thin Factory checkout

`<thin-factory>` is a checkout of `mohasarc/thin-factory` at the version the Project pins. Every Kit and command below is in it.

1. **The version** is `thin_factory_version` in `.thin-factory/config.yml`. Before Install, when the Project has no `.thin-factory/`, it is the tag of the latest release, `gh release view --repo mohasarc/thin-factory --json tagName --jq .tagName`, or the full SHA of the default branch's head when there is no release, `gh api repos/mohasarc/thin-factory/commits/HEAD --jq .sha`. Install pins that version.
2. **It needs** Node 24 or later and pnpm. Check both first. When one is missing, name it and stop.
3. **The checkout** lives in the user cache folder, at `${XDG_CACHE_HOME:-$HOME/.cache}/thin-factory/<version>`.
   - When it is missing, clone it with your own `gh` login, which must be able to read `mohasarc/thin-factory`: run `gh repo clone mohasarc/thin-factory <thin-factory> -- --quiet`, then `git -C <thin-factory> checkout --quiet --detach <version>`.
   - When it exists, `git -C <thin-factory> rev-parse HEAD` must equal `git -C <thin-factory> rev-parse "<version>^{commit}"`. Otherwise delete it and clone it again.
   - Then, every time, run `pnpm install --prod --frozen-lockfile` inside `<thin-factory>`. It finishes at once when nothing is missing, and repairs an install that stopped halfway.

Upgrade needs a second checkout, `<target>`, of the version it moves to: the version the Owner names, or else the latest release's tag, or the default branch head's full SHA while there is no release, found as in 1. Make it exactly as in 2 and 3, at `${XDG_CACHE_HOME:-$HOME/.cache}/thin-factory/<target version>`. When `<target>` has no `kits/upgrade/upgrade.md`, the target is older than Upgrade itself, and Upgrade can't move the Project to it: say so, read nothing else from `<target>`, and stop. Change nothing in the Project.

Never change a file in `<thin-factory>` or `<target>`. A change to the Thin Factory is a PR to `mohasarc/thin-factory`.

## Owner-run Steps

Run them here, with the Owner, from the Project root. Read the Step's Kit in full and follow it. The Kit names everything else to read, and the Step's Overlay `.thin-factory/steps/<step>.md` wins over it on conflict.

| The Owner asks | Step | Kit, in `<thin-factory>` unless it says otherwise |
| --- | --- | --- |
| "install the thin factory" | Install | `kits/install/install.md` |
| "run the thin factory doctor" | Doctor | `kits/doctor/doctor.md` |
| "upgrade the thin factory", optionally naming a version | Upgrade | `kits/upgrade/upgrade.md`, read from `<target>` |

## Main Loop Steps by hand

The Main Loop runs from the Thin Factory workflow in GitHub Actions. To see what an event would start, or to run one Step here, from the Project root:

- `node <thin-factory>/bin/thin-factory route <event> …` prints the Steps the event selects and runs nothing. `--help` lists each event's options.
- `node <thin-factory>/bin/thin-factory run <triage|build|fix|gate|owner-decision> [--issue <identifier>] [--pr 57]` runs that Step's agent on the Harness the config selects, which must be installed and logged in here. The Step needs what it gets in GitHub, in your environment: the secrets the Tracker's setup doc names (`providers/tracker/<tracker.provider>/setup/install.md`, Secrets), and in `GH_TOKEN` the Reviewer's token for `gate` or the Builder's for every other Step. Never your own token: the Step acts as its identity. `run build --issue <identifier>` builds that Issue without a pick call: as it stands when it is In Progress, or claimed when it is an eligible Todo Issue within the caps. After `owner-decision` or `gate`, a due fix prints `fix due: thin-factory run fix …`, and under `build_strategy: continuous`, after `triage`, `gate`, `owner-decision` or a build call, a due Build prints `build due: thin-factory run build`, and `triage` then also needs the Tracker's settings and secrets; nothing starts them here, so run those commands yourself.

A local `run build` claims and builds one Issue, in this process, with no GitHub Actions run named after it. Run it only while no `build` run is going in GitHub Actions: their pick call would return its Issue as an Orphaned Build. Run `fix` only while no fix Build runs in GitHub Actions: fix Builds run one at a time.

## This file

It is a copy of `skills/thin-factory/SKILL.md` in `<thin-factory>`. Change it there, not here.
