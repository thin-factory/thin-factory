# Design skeleton (settled 2026-12-01)

High-level shape agreed in the first design session. Deferred details live in `TODO.md`. Terms: `GLOSSARY.md`. Why-decisions: `docs/adr/`.

## Scope
- MVP = **Main Loop** only. **Discovery Loops** and **Self-Healing Loops** later, except Self-Healing's one-time gap scan at install.
- Owner's off-factory ideation is outside the Factory; the Factory defines only intake.

## Intake
- Idea → Idea Pool → Owner promotes → Issue → Backlog → Triage (daily cron) → Ready Issue.
- Owner-set fields: Triage never edits; may comment suggestions.
- Held Issues (explicit `owner-held` marker, not assignee): Triage may tidy and rank, never makes Ready.
- Blockers gate Build. Sub-Issues split by logic, each deployable to production alone.
- Ready bar: loose skeleton (type, objective, benefit, acceptance criteria, priority + rank, source). Deferred.

## Main Loop
- Limits (Project Config, defaults): 1 Issue in Building, ≤3 In Review, 3 Builds/day. Hitting a cap idles Build.
- Build = `work-to-prs` via a contract (Ready Issue in → one PR linked to Issue, or failure report out). Needs new `single` grouping and `auto` publish modes.
- Too large mid-Build → stop, back to Backlog with suggested split.
- Blocker or 3 failed Gate rounds → `needs-owner`, back to Backlog with report; loop moves on.
- Gate = Project checks (CI) + Reviewability Check against the Decision Brief. No extra code-review agent.
- Decision Brief: self-contained, brief; why, what changed in product terms, before/after (video preferred), how to check in <1 min. UI changes need before/after + preview link. Contract deferred.
- Owner Decision on the Code Host: approve → Factory merges, Issue Done; `/reimplement <note>` → Ready, rebuilt from scratch; `/reject <reason>` → Canceled, reason recorded; plain close = reject without reason.
- Every merge needs Owner approval; auto-merge scope widens as guardrails strengthen.
- Main moves (incl. merged Owner PR) → main is merged into each waiting PR (In Review or Ready), which is re-Gated. A PR that conflicts fails its Gate round and goes back to Ready for a fix Build that merges main in.
- Owner PRs: optional Issue link (merge moves it to Done), skip Build and Reviewability Check; Project checks still run.
- Done = merged. Deployment is the Project's CD.

## Architecture
- Code orchestrates, agents execute steps (ADR 0001): TypeScript CLI run by GitHub Actions; Harness invoked headless once per step.
- Agent jobs hold no Provider secrets (ADR 0003): a step that runs a Harness splits into Provider jobs (Linear and GitHub writes via the CLI) and an agent job with only the Harness credential, handing over the branch as a git bundle and the agent's report as an artifact. Provider secrets live in a default-branch-only GitHub Environment, the GitHub token cannot write workflows, and Provider jobs use no Actions cache.
- Harness-agnostic; start with Claude Code on subscription OAuth (GitHub secret).
- Factory vocabulary canonical; Providers behind adapters (ADR 0002). Start: Linear = Tracker (team per Project), GitHub = Code Host (PRs, Actions, scheduling).
  - Tracker verbs: list by status, read/write fields, set status, label, comment, relate (blocker, sub-issue), link PR.
  - Code Host verbs: open PR, read checks, read Owner Decision, merge, close, schedule run.
- No Factory database: state lives in Providers. Statuses: Idea → Backlog → Ready → Building → In Review → Done / Canceled.
- Audit trail: each step run posts one comment on its Issue (step, start/end, result, run link). Dashboard later.

## Packaging and install
- Core never edited in a Project; everything project-specific lives in a Project-owned config dir that upgrades never touch. Delivery mechanism open (must not be Harness-specific).
- Install: agent-led interview + repo inspection, Provider-specific setup instructions. Writes Project Config, creates tracker statuses/labels, adds workflows, lists secrets for the Owner.
- Install assumes an agent-ready (scaffolded) repo; scaffolding is a separate tool.
- Missing checks/CI/deploy/preview → filed as `self-healing` Issues; until they exist the Gate is the Reviewability Check alone.
- Baseline check policy shipped by the Factory: strict types, no lint suppressions, tests for behaviour changes.

## Known limits
- What the MVP does not handle yet, and what has run only against fakes: `docs/known-limits.md`.

## Pilots
1. Kudospage rebuilt greenfield in a new repo (v1 stays live until replaced). QRs That Last next.
2. The Factory building itself.

Factory repo: `mohasarc/factory`, private until stable.
