# Thin Factory

A software factory that advances a **Project** with minimal human involvement, as a thin layer that coordinates **Harnesses** and **Providers**: work enters as **Ideas** and **Issues**, agents build it, and the **Owner** steers and approves.

## Language

### Parties

**Thin Factory**:
The reusable core that runs inside a **Project**. A thin layer that coordinates **Harnesses** and **Providers**; ships default rules, **Kits** and loops, each replaceable per Project. Neutral about what the Project is.
_Avoid_: Engine, platform, Factory

**Project**:
A codebase the **Thin Factory** is installed into, greenfield or existing.
_Avoid_: Species, app, host

**Project Config**:
Everything specific to one **Project** that the **Thin Factory** reads: its rules, checks, priorities and sources. Owned by the Project; never changed by a Thin Factory upgrade.
_Avoid_: Settings, overrides

**Owner**:
A person who steers a **Project** through the **Thin Factory**: writes or promotes **Issues**, overrides **Triage**, and makes the **Owner Decision**.
_Avoid_: User, human, admin

**Harness**:
The agent runtime that executes a **Thin Factory** step, e.g. Claude Code, Codex, Cursor.
_Avoid_: Agent, model

**Provider**:
An external tool a **Project** uses for a **Thin Factory** concern, e.g. Linear as tracker. The Thin Factory reaches each one through an adapter that translates Thin Factory terms into the Provider's.
_Avoid_: Integration, backend

### Intake

**Idea**:
Raw input not yet fit for **Triage**, from research, simulated users or an **Owner**.
_Avoid_: Ticket, suggestion

**Idea Pool**:
The collection of **Ideas** awaiting promotion to **Issues**.
_Avoid_: Inbox, container, ideation box

**Issue**:
A unit of work in the **Backlog**, either awaiting **Triage** or already a **Ready Issue**.
_Avoid_: Ticket, task

**Backlog**:
The set of **Issues** the **Thin Factory** may build.
_Avoid_: Queue, list

**Sub-Issue**:
An **Issue** split from a larger one along a logical seam, deployable to production on its own without regressions. The parent is done when all its Sub-Issues are.
_Avoid_: Subtask, chunk

**Blocker**:
An **Issue** that must be done before another **Issue** may enter **Build**.
_Avoid_: Dependency, prerequisite

**Held Issue**:
An **Issue** an **Owner** has marked as not for the **Thin Factory** to build. **Triage** may tidy and rank it but never makes it a **Ready Issue**.
_Avoid_: Manual issue, assigned issue

**Ready Issue**:
An **Issue** that meets the Ready bar: specified and prioritised enough to build without asking anyone. **Triage** moves it to Todo.
_Avoid_: Triaged issue, groomed issue

**Triage**:
The scheduled step that cleans, tags, completes and ranks **Issues** in the **Backlog**. **Owner**-set fields are outside its reach.
_Avoid_: Grooming, prioritisation

**Step**:
One unit of **Thin Factory** work (Triage, Build, Fix Build, Gate, Owner Decision, Install, Doctor, Upgrade): a trigger, an agent, and its **Kit**.
_Avoid_: Job, stage, task

**Kit**:
What a **Step**'s agent is given: skills, rules, instructions, tools and the **Provider** docs it needs.
_Avoid_: Toolbox, bundle, prompt

**Overlay**:
A **Project**'s per-**Step** instructions, read after the core **Kit** and winning on conflict. Part of **Project Config**.
_Avoid_: Override, patch, fork

**Install**:
The **Owner**-run **Step** that sets the **Thin Factory** up in a **Project**: **Project Config**, **Providers**, workflows, identities, secrets. Ends with **Doctor**.
_Avoid_: Init, setup, bootstrap

**Doctor**:
The **Owner**-run **Step** that checks a **Project** against the default **Thin Factory** setup and repairs what it can.
_Avoid_: Health check, self-healing

**Upgrade**:
The **Owner**-run **Step** that moves a **Project** to a newer **Thin Factory** version and reviews its **Overlays** against it. Ends with **Doctor**.
_Avoid_: Update, migration

**Thin Factory Event**:
Something that happened, in the **Thin Factory**'s own closed vocabulary (a schedule fired, a PR comment, CI finished), independent of where the Thin Factory runs.
_Avoid_: Trigger, webhook

**Route**:
A rule in the route table that selects a **Step** when a **Thin Factory Event** matches its filters.
_Avoid_: Trigger rule, binding

**Router**:
The deterministic part of the **Thin Factory** that matches each **Thin Factory Event** against the **Routes** and runs the selected **Steps**.
_Avoid_: Dispatcher, orchestrator

**Entry**:
An environment-specific adapter (GitHub Actions, local, a server) that turns native events into **Thin Factory Events** and hands them to the **Router**.
_Avoid_: Runner, workflow

**Status Line**:
A one-line, disposable comment marking a **Step** run. Nothing reads it.
_Avoid_: Run comment, log

**Report**:
A purposeful comment for an **Owner** or the next agent: why a **Build** failed, a requested split, a **Reimplement** note.
_Avoid_: Status comment, note

### Loops

**Main Loop**:
The cycle Triage → Build → Gate → Owner Decision → Merge that turns **Ready Issues** into merged changes.

**Discovery Loop**:
A scheduled loop that looks outside the **Project** (web, competitors, simulated users) and produces **Ideas**.
_Avoid_: Producer loop, research loop, ideation agent

**Self-Improvement Loop**:
A scheduled loop that looks at **Thin Factory** outcomes and produces **Issues** that improve the **Project** and its guardrails, plus suggestions for improving the **Thin Factory** itself.
_Avoid_: Self-healing, hardening, maintenance

### Main Loop steps

**Build**:
The step that turns one **Ready Issue** into one PR.
_Avoid_: Implementation run, mutation

**Fix Build**:
The `fix` **Step**: a **Build** of an **Issue** in Needs Fix, claimed into Fixing. It runs on the Build **Kit** and the Build **Overlay**.
_Avoid_: Rework, rebuild

**Gate**:
The automated checks a PR must pass before an **Owner Decision**: the **Project**'s checks plus the **Reviewability Check**. Failure sends it back to **Build**.
_Avoid_: CI, review

**Decision Brief**:
The PR description a **Build** produces: self-contained and brief, stating why the change exists, what changed in product terms, and its before/after (video preferred, else visuals or example behaviours), so an **Owner** can decide without reading code.
_Avoid_: PR description, summary

**Reviewability Check**:
The **Gate** judgement of whether an **Owner** can decide on a PR from its description and evidence alone, without reading code, and whether the PR needs an **Owner Decision** at all.
_Avoid_: PR review, code review

**Done**:
The state of an **Issue** whose PR is merged. Deployment belongs to the **Project**, not the **Thin Factory**.

**Owner Decision**:
An **Owner**'s verdict on a PR: approve, reimplement, or reject.
_Avoid_: Human review, approval

**Owner PR**:
A PR an **Owner** writes outside the **Main Loop**. It may link an **Issue** but needs none, and skips **Build** and the **Reviewability Check**.
_Avoid_: Manual PR, human PR

**Reimplement**:
An **Owner Decision** that discards the PR and returns the **Issue** to Todo with the Owner's note attached.
_Avoid_: Retry, redo

**Reject**:
An **Owner Decision** that cancels the **Issue** and records why.
_Avoid_: Close, decline
