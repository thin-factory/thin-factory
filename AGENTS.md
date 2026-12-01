# Factory

## What this is

Factory is a reusable software factory for its Owner (Mo). It installs into other Projects and runs their loops: Triage of a Linear Backlog, a Build of one PR per Ready Issue, a Gate (CI plus a Reviewability Check), and the Owner Decision. A TypeScript CLI run by GitHub Actions orchestrates; each agent step runs headless in any Harness (Claude Code first, also Codex and Cursor), so nothing here may depend on one Harness.

## Where things are

- `GLOSSARY.md`: the vocabulary. Use its terms and avoid the ones it lists under _Avoid_.
- `docs/design.md`: the agreed design.
- `docs/adr/`: the decisions and why they were made.
- `TODO.md`: the local tracker until Linear is connected.

## Commands

Node 24 runs the TypeScript directly; there is no build step. Verify with the same steps CI runs:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
```

## How we work

- Rules live in `.agents/rules/` and skills in `.agents/skills/`.
- Project-specific skills end in `+` (e.g. `.agents/skills/deploy+/`) and are committed. The others are copied from mo-skills and gitignored.
- Work lands as reviewed PRs on GitHub (`mohasarc/factory`, private), integrating into `main`.
- Keep this file short. Add a fact here only when an agent would otherwise get it wrong.
