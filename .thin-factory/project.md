# Project

What this Project builds and why. Every Step agent reads this after `AGENTS.md`. `AGENTS.md` says how to work in the code; this file says what to build and why, so don't repeat `AGENTS.md` here.

## Product context

For its Owner (Mo) and the Owners of other Projects: a thin layer that installs into a Project and runs its Main Loop (Triage, Build, Gate, Owner Decision) on a Backlog in Linear or GitHub Issues, so the Project advances with little human involvement. Harnesses and Providers stay replaceable per Project.

## Priorities

1. The Main Loop runs reliably end to end on real Providers, starting with this repository.
2. Close the known limits that make Owners step in.
3. More Harnesses and Providers (Codex, Cursor), without depending on any one Harness.

## Anti-goals

- No agent runtime of its own: the Thin Factory coordinates Harnesses.
- Code only for the Router and guards; everything else lives in Kits.
- Nothing that depends on a single Harness or Provider.
- No auto-merge without the Owner's approval.

## Ready bar additions

- An Issue whose author isn't an Owner is Ready only once an Owner has commented on it approving it to be built. Until then it stays in Backlog, labelled, prioritised and with its questions in a Triage suggestion Report.
