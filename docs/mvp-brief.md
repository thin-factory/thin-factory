# MVP build brief

Input for one `work-to-prs` run that builds the Factory MVP. The Owner is not available mid-run: answer open questions from the docs below, pick the simplest option, and record the choice in the Decision Brief.

## Read first
- `GLOSSARY.md`: use these terms in code, comments and PRs. No synonyms.
- `docs/design.md`: the agreed design. Binding.
- `docs/adr/`: why code orchestrates and why Providers sit behind adapters.
- `TODO.md`: deferred work. Don't build it; stub where needed.

## Goal
A TypeScript CLI plus shipped agent instructions that run the **Main Loop** for one **Project**: Triage → Build → Gate → Owner Decision → Merge, with Linear as Tracker and GitHub as Code Host, invoked from GitHub Actions.

## In scope
1. **Domain core**: Issue statuses and transitions, caps (WIP, In Review, Builds/day), Blocker and Held rules, next-Issue selection, Gate round counting, `needs-owner`. Pure code, no Provider types.
2. **Ports**: `Tracker`, `CodeHost`, `Harness`, with the verb sets in `docs/design.md`. `Harness` needs only "run this prompt in this repo, headless, return result".
3. **Adapters**: Linear (Tracker), GitHub (Code Host), Claude Code headless (Harness). Fakes of all three for tests.
4. **CLI commands**: one per loop step (triage, build, gate, owner decision, main-moved), plus `init` that writes a Project Config template and creates tracker statuses and labels.
5. **Project Config**: `.factory/` in the Project. Schema validated at load. Holds Provider choice, Harness, check commands, caps, priorities, extra guidance.
6. **Agent instructions** (Harness-neutral markdown, shipped in core): Triage, Reviewability Check, Build wrapper around `work-to-prs` (contract: Ready Issue in → one PR linked to the Issue, or a failure report), install interview, install gap scan.
7. **Workflow templates** for GitHub Actions: daily Triage cron, Build tick, Gate on PR events, Owner Decision on review/comment, main-moved on push.
8. **Run comments**: each step posts one comment on its Issue (step, start/end, result, run link).

## Out of scope
- Discovery and Self-Healing Loops (beyond the install gap scan).
- Dashboard, auto-merge, any database.
- Changes to `work-to-prs` itself (lives in `mohasarc/mo-skills`). If it lacks single-PR or auto-publish behaviour, the Build wrapper does what it can and the Decision Brief lists the gap.
- Final Ready bar and Decision Brief contract: use the skeletons in `docs/design.md`.
- Publishing to npm; choosing the delivery mechanism.

## Constraints
- v1 failed by over-engineering. Fewest moving parts that meet the design. No speculative abstractions beyond the three ports.
- Strict TypeScript, strict lint, no suppressions. Tests for every behaviour.
- No Harness-specific assumptions outside the Claude Code adapter.
- No secrets in the repo; workflows read them from GitHub secrets.

## Done when
- Typecheck, lint and tests pass.
- An integration test drives a full Main Loop on fakes: Idea promoted → Triage → Ready → Build → Gate fail → Build → Gate pass → each Owner Decision (approve, reimplement, reject) → expected statuses, comments and caps.
- Blocked and Held Issues are never picked; caps idle Build.
- `factory --help` lists every command.
- Live Linear/GitHub runs are not required; the Decision Brief says what remains unverified against real Providers.
