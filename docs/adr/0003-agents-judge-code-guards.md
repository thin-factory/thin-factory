# Agents judge; code only guards

Each Thin Factory step is an agent given a kit of skills, rules, instructions and tools, configurable per Project. Code exists only for guarantees whose breach is irreversible or burns budget: triggers, budget caps, "a Held Issue is never built", and a pick guard (Ready, not Held, no open Blocker). Everything else (ranking, picking, readiness, splitting, the Decision Brief, the Reviewability Check, conflicts, Owner comments) is skill. Where a Provider can enforce a guarantee natively (branch protection for merge authority), we use it instead of our code.

## Considered Options

- **Code orchestrates the loop and owns its rules** (former ADR 0001, built as mvp-v0): a TypeScript domain core selected Issues, applied triage policy and parsed Owner commands; agents returned JSON. Dropped: 3.7k source and 8.8k test lines, rigid (changing priority order needed a code change), and ~50 coded edge cases an agent can judge at run time.
