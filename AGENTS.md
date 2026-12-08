# Thin Factory

## What this is

Thin Factory is a reusable software factory for its Owner (Mo): a thin layer that coordinates Harnesses and Providers, not one more agent runtime. Everything it coordinates is replaceable per Project: the tracker, the git host, rules, Kits and loops. It installs into other Projects and runs their loops: Triage of a Linear Backlog, a Build of one PR per Ready Issue, a Gate (CI plus a Reviewability Check), and the Owner Decision. Each Step is an agent with a Kit of skills, rules and tools; code exists only for the Router and guards (ADR 0003). Steps run headless in any Harness (Claude Code first, also Codex and Cursor), so nothing here may depend on one Harness.

## Where things are

- `GLOSSARY.md`: the vocabulary. Use its terms and avoid the ones it lists under _Avoid_.
- `docs/adr/`: the decisions and why they were made.
- `docs/` holds lasting docs about how the Thin Factory works. Plans, specs and todos belong in the tracker (locally, gitignored `plans/` until Linear is connected), never in git.

## Commands

Verification, the same steps CI runs (Node 24, pnpm 12):

```bash
pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint && pnpm test
```

- `node bin/thin-factory route <event> [--schedule, --step, --pr, --branch, --author, --actor, --state, --conclusion]`: dry run, prints which Steps the event selects. Each event kind needs the options for its fields (`--help` lists them), e.g. `route pr.comment --pr 57 --branch thin-factory/KUD-42 --actor mohasarc`.
- `node <thin-factory>/bin/thin-factory run <triage|build|fix|gate|owner-decision> [--issue KUD-42] [--pr 57]`, from a Project root: dispatches the Step, with the Issue and the PR as facts in the agent's prompt, and runs its agent on the Harness the config's `harness` selects: Claude Code (`claude` on `PATH`) by default, or Codex (`codex`). Exits with the agent's exit code. `build` also needs a `tracker` and its settings (on Linear, `LINEAR_API_KEY` and `tracker.team`) and otherwise exits 1 naming what is missing, e.g. `error: build needs tracker`: it checks the caps (`max_building` 0 idles without the pick call), runs the pick call, claims the first eligible Issue and runs the build call, or prints `build: idle, <reason>` (e.g. `max_in_review reached (3/3)`, which counts In Review and In Progress) and exits 0. `build --issue KUD-42` runs no pick call: it runs only the build call when KUD-42 is In Progress, checks the caps and claims it when it is an eligible Todo Issue, and otherwise idles naming why (e.g. `KUD-42 not in Todo or In Progress (In Review)`). `fix` runs the same way on the Build Kit, with the same needs, but picks from Needs Fix, claims into Fixing, checks only `max_fix_builds_per_day` before the pick call and `max_fixing` after it, and prints `fix: idle, <reason>`, without an agent call when no Issue is in Needs Fix or Fixing. `gate` needs a non-empty `GH_TOKEN` (the Reviewer's), `code_host.repository` and the tracker's settings: with `--pr` it first prints `gate: waiting, <reason>` and exits 0 while a `ci_workflows` run on the PR head hasn't finished, or `gate: skipped, <reason>` while the PR's Issue isn't In Review or, for a routed event, on a head already judged after its CI finished, then counts the PR's failed `thin-factory/gate` rounds and states `Gate round: <n> of <max> (<mode>)` in the prompt; without it the agent re-checks every Thin Factory PR In Review. `owner-decision --pr 57` acts on the Owners' word on that PR, and needs the tracker's settings. After the `owner-decision` or `gate` agent ran, whatever its exit code, a fix is due when an Issue is in Needs Fix and `max_fix_builds_per_day` leaves room: `run` prints `fix due: thin-factory run fix [--issue KUD-42]`. Under `build_strategy: continuous`, after the `triage`, `gate` or `owner-decision` agent ran and after a `build` call, a Build is due when an Issue is in Todo and the caps leave a Build slot: `run` prints `build due: thin-factory run build`. There `triage` also needs the tracker's settings, and a failed check still starts the due fix, then exits 1 with `error: build due check failed: <reason>`.
- `node <thin-factory>/bin/thin-factory entry github`, inside a GitHub Actions run: converts the run's event (`GITHUB_EVENT_NAME`, `GITHUB_EVENT_PATH`; also needs `GITHUB_REPOSITORY` and `GH_TOKEN`), prints the decision and writes `steps=<JSON list>` to `GITHUB_OUTPUT`. With `--run <step>` it instead runs that Step's agent when the same event selects it, with that event as the prompt's facts, and writes every Step it starts, such as a due fix or a due Build, as `start_requests=<JSON list>` (e.g. `[{"step":"fix","issue":"KUD-42"},{"step":"build","buildStrategy":"continuous"}]`) to `GITHUB_OUTPUT`. The workflow's next step dispatches each, in order, with `github.token`. A due Build's `build` run gets the `build_strategy` input `continuous`, and idles with `build: idle, build_strategy is scheduled` when the config it reads says `scheduled`. A `build` run without an Issue there claims one eligible Issue per free Build slot instead of building, prints `build: claimed KUD-1, KUD-2` and starts a `build` run for each (`[{"step":"build","issue":"KUD-1"},…]`). When a claim fails after others succeeded, it still starts the claimed ones, prints `build: claimed KUD-1, failed to claim KUD-2: <reason>` and exits 1. When `max_fix_builds_per_day` instead holds the PR's Issue in Needs Fix, `status_lines` is on and `code_host.repository` is set, it posts `Thin Factory · Fix Build waiting: <reason>, resumes after 00:00 UTC` on the PR with `GH_TOKEN`.
- `node <thin-factory>/bin/thin-factory workflow github`, from a Project root: prints the `.github/workflows/thin-factory.yml` generated from the config (needs `thin_factory_version`).
- All of them read `.thin-factory/config.yml` from the current directory. An invalid config exits 1, naming the bad key, and runs nothing.
- `pnpm schema`: regenerates `schema/project-config.schema.json` after a config schema change. A test fails until it is regenerated.

## How we work

- Rules live in `.agents/rules/` and skills in `.agents/skills/`.
- Project-specific skills end in `+` (e.g. `.agents/skills/deploy+/`) and are committed. The others are copied from mo-skills and gitignored.
- Work lands as reviewed PRs on GitHub (`mohasarc/thin-factory`, private), integrating into `main`.
- Keep this file short. Add a fact here only when an agent would otherwise get it wrong.
