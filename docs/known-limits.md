# Known limits

What the Thin Factory doesn't handle yet, and what hasn't run against the real Providers. Install walks the Owner through the limits that apply to their Project. Terms: `GLOSSARY.md`.

## Known limits

### Setup

- The Project repository must belong to an organization, and each Thin Factory identity must be a member of it. A fine-grained token reaches only repositories of its own account, or of an organization whose member it is: never a repository where its user is a collaborator only. A repository in a personal account moves to an organization before Install, and each identity takes a seat of the organization's plan.
- Doctor reads the identities' organization membership only when the Owner running it is a member of the organization too. A repository admin who is an outside collaborator gets the membership marked not verified.
- An organization holds each fine-grained token for an owner's approval by default. A held token reads public resources only: on a private repository every Step gets `404`, and on a public one every write fails. Install asks the Owner to have both tokens approved, or the requirement turned off, and Doctor names a token whose writes fail.
- Rulesets need a public repository, or a paid GitHub plan for a private one. Without them nothing requires the Gate or blocks force pushes to Thin Factory branches, so Install stops before it writes anything.
- A ruleset can't tell Thin Factory PRs from others, so the default branch ruleset requires `thin-factory/gate` and an approval on every PR into the default branch, where spec §8.1 asks for it on Thin Factory PRs only. The Gate judges only Thin Factory PRs, so every other PR, a collaborator's or a dependency bot's, merges only through an admin's bypass.
- Only the Reviewer should write commit statuses, so nobody else can forge `thin-factory/gate`. Install and Doctor keep the Builder token and the Project's workflows from writing them. A human collaborator with write access, or a GitHub App with commit statuses write (a preview deploy service, say), can still set `thin-factory/gate`.
- The Owners bypass the default branch rules through the repository's admin role. An Owner who isn't a repository admin can't bypass, so their own PRs can't merge: they never get a `thin-factory/gate` result, because the Gate ignores Owner PRs.
- Doctor checks a secret's value only when the Owner's environment holds it under the secret's own name. Otherwise only a successful Thin Factory run shows that the stored secret works. The value in the Owner's environment may also differ from the stored one.
- Doctor writes a regenerated `thin-factory.yml` into the working tree and reports it as `✗` until the Owner commits and pushes it. Spec §8.2 calls it `↻ fixed`. A hand edit to `thin-factory.yml` is overwritten in the working tree; git shows the diff.
- Doctor checks that `gh` has `--attach` only on the Owner's machine. A runner without it stops each Build with a Build failed Report.
- A GitHub Issues Tracker needs a GitHub Project owned by the organization that owns the Project repository, and its Issues in one repository of that organization. A fine-grained token has one organization as its resource owner and can't reach a Project of a personal account, so a Project owned by a user or by another organization can't be the Tracker.
- GitHub doesn't say which Status a Project's "Item added" or "Item reopened" workflow sets. Install asks the Owner to turn them off or set them to Idea or Backlog, and Doctor marks an enabled one `✗` until the Doctor Overlay records the Owner's word.
- Install can't change a Project's workflows: GitHub's API doesn't allow it. It walks the Owner through turning on "Auto-add to project" for the Issues repository and setting "Item added to project" to Backlog in the UI, and reads the workflows to confirm they are enabled. Without them an Issue reaches Triage only once someone adds it to the Project with a Status.
- The auto-merge policy is `never`. The Gate Overlay is where a later policy would go.
- Schedules are checked as five-field cron syntax only: `99 * * * *` passes and `0 6 * * MON` is rejected. A Route's `when.schedule` isn't checked against `schedules`.
- `routes` replaces the whole default route table, and `schedules` the whole default map. Only `caps` and `harness` merge key by key.

### The GitHub Actions Entry

- A run waiting behind a running one for the same Step is queued, not skipped (spec §7.5 says skipped). GitHub keeps one pending run per group and replaces it with a newer one.
- Every push to any branch starts a route job that ends in `no route`. It costs Actions minutes.
- When the default branch moves between the route job and the run job, the run job reads the newer config. It still runs only its own Step, and only when the event selects it.
- Each workflow in `ci_workflows` sends its own `checks.completed`, so a head with several CI workflows gets several Gate runs. They queue per PR, and the Thin Factory skips the ones that come after a result.
- A Gate run without a PR (`main.moved`, a sweep) can overlap a PR's Gate run.
- The Harness command line is installed from npm by exact version, without an integrity hash.
- After an Owner Decision or Gate run whose agent ran, the run job dispatches `fix` when an Issue is in Needs Fix and `max_fix_builds_per_day` leaves room. A fix the daily cap holds, or an Issue the Owner moved to Needs Fix by hand, waits for the next scheduled `fix` run, at :30 each hour by default (`schedules.fix`), or for the Owner to dispatch `fix`. A local `thin-factory run owner-decision` or `run gate` only prints the `fix` command.
- The dispatched `fix` run waits in the `fix` concurrency group and picks among every Issue in Needs Fix. The Issue it names is a hint only: GitHub replaces a pending run in the group with a newer one.
- The agent timeout stops the agent process only, not the processes it started.
- The follow-up step that dispatches the Steps a run starts, such as `fix`, holds the run's `github.token`, with `actions: write`, after the agent exits. A process the agent left running could read it from that step's environment.

### Build

- In GitHub Actions, up to `max_building` Builds run at once, each in its own `build <identifier>` run, and fix Builds run one at a time. A local `thin-factory run build` builds one Issue in its own process and has no run, so a `build` pick call in GitHub Actions meanwhile returns its Issue as an Orphaned Build. A local `run fix` alongside a fix Build in GitHub Actions breaks the one-at-a-time rule.
- A `build` pick run and the Builds it starts wait in different concurrency groups (`thin-factory-build`, `thin-factory-build-<identifier>`). An Owner's dispatch of `build` for a Todo Issue isn't serialized with a pick run, so the two can claim one Build past `max_building`.
- Under `build_strategy: continuous`, a run starts a `build` pick run after a Triage, Gate or Owner Decision run whose agent ran and after a build call ends, when an Issue is in Todo and the caps leave a Build slot. An Issue the Owner moves to Todo in Linear, or a PR closed by someone who isn't an Owner, starts a Build only at the next `build` schedule run or an Owner's dispatch: no Linear event reaches GitHub Actions, and `pr.closed` routes only for Owners. A local run only prints `build due: thin-factory run build`.
- The daily caps restart at 00:00 UTC, but only a run checks them: with `schedules.build` skipping 00:00 UTC, the first Build of the day waits for its next tick, or for another run under `continuous`.
- Under `continuous`, Todo Issues that are all blocked, held or parents start a `build` pick run at each such run, and its pick call idles.
- A Build that ends with its Issue still In Progress, after a timeout or a crash, keeps holding its Build slot when the run checks for a due Build. Only a pick call returns it as an Orphaned Build, so with every slot held the next Build waits for the `build` schedule run.
- A `build` pick call runs while `max_building` is reached, unless it is 0, since it may return Orphaned Builds that free a slot. With every slot held by a running Build, it changes nothing and the run idles after it.
- The Orphaned Build rules tell the two Steps' In Review Issues apart by the status the Issue last entered In Review from, whoever moved it.
- A `fix` run with no Issue in Needs Fix or Fixing idles before its pick call. An In Review Issue that last entered In Review from Fixing and is an Orphaned Build waits until a `fix` run finds an Issue in one of them.
- The claim is an unconditional move. An Owner moving an Issue by hand between the two Steps' pick guards can let both claim it; the later claim sets its status.
- Builds per day are the Issues' moves to In Progress since 00:00 UTC in Linear history, and fix Builds per day their moves to Fixing. Any move counts, the Owner's too, and only the first 50 history entries of an Issue are read.
- On a GitHub Issues Tracker, builds per day are the Issues' `Status` moves on the Project to In Progress since 00:00 UTC, and fix Builds per day their moves to Fixing. A move marked `wasAutomated` doesn't count, and only the first 50 `Status` changes of an Issue since then are read.
- The caps count Issues by the exact state names `providers/tracker/linear/mapping.md` lists for them, or the exact `Status` options `providers/tracker/github/mapping.md` lists. A state or option named otherwise counts 0, and its cap passes.
- On a GitHub Issues Tracker, every count reads every item of the Project, 100 per request: at 500 items a Build's caps check takes about 25 requests. The guards read an Issue's first 20 unarchived Project items only, so an Issue on more than 20 Projects can look absent from the Project. An archived item is off the Project: the guards don't count, pick or claim it.
- A claim that fails after the pick guard passed leaves the Issue in Todo or Needs Fix. A Build that crashes leaves it In Progress or Fixing, and the next pick call of its Step returns it as an Orphaned Build: `build` for In Progress, `fix` for Fixing.
- An open PR whose head has no Thin Factory run (a `[skip ci]` commit, say) has no push time, so its Issue stays In Review until the default branch moves or the Owner moves it.
- The push-time rule needs the clocks of Linear and GitHub to differ by less than the gap between a Build's In Review move and its push.
- The Builder token can't push a change to `.github/workflows/`. An Issue that needs one stays with the Owner.

### Gate

- A workflow in `ci_workflows` that doesn't run on every Thin Factory PR, for example because of a `paths` filter, keeps the Gate waiting forever.
- Only the first 100 statuses of a commit are read, for the round count and for "already judged".
- "Already judged" assumes that a finished run's `updated_at` changes only on a re-run. Otherwise a judged head is judged again; the worst case is a duplicate Report.
- When every round has failed, the Gate agent still runs, because giving up needs it.
- In a Project without CI, `pr.opened` can start the Gate before the Build has attached its images. That costs a round.
- A Build that dies after moving its Issue to In Review and before pushing leaves the Issue In Review with no new head. Nothing Gates it until the next push or a dispatch, and it holds an In Review slot.
- An Owner note that arrives in the seconds between a Build's last read In Progress or Fixing and its In Review move is addressed with the Issue In Review, so a `checks.completed` for the old head can Gate it.
- Install's push to the default branch is a `main.moved`, so it starts one Gate run. That run finds no Thin Factory PR and changes nothing.
- An Owner's dispatch for a PR whose head the Gate already judged judges it again. A new failure adds a round.
- `main.moved`, and a dispatch without a PR, only re-check mergeability. A PR that missed its Gate is gated by `thin-factory run gate --pr <number>` or by its next CI completion.

### Owner Decision

- Owners are matched by GitHub login. Without `owners`, no review, comment or close reaches the Owner Decision.
- A close with a comment sends both a `pr.comment` and a `pr.closed`. The second run skips a word that an Owner note Report already links to.

### Upgrade

- Upgrade replaces the whole `thin-factory.yml`. It shows the diff of a hand edit and asks first, but a yes drops the edit.
- A Project whose config has `routes` keeps its own route table, so it doesn't get the target's route changes. Upgrade names them.
- Upgrade changes no Linear status or label and no repository rule itself. Doctor, at its end, creates missing statuses and labels, sets each listed status's color and order from `providers/tracker/linear/mapping.md`, creates the Thin Factory branch ruleset, and shows the rest.
- A run already going when Upgrade pushes finishes on the pinned version. An open Thin Factory PR that the pinned version built is judged by the target's Gate from then on.

### Credentials (spec §7.7)

- Step agents hold the Thin Factory tokens and, on Linear, the Project's Linear key; on GitHub Issues the tokens themselves reach the Tracker. A misled agent can edit Issues or push to Thin Factory branches. It can't merge past the default branch rules, change workflows or deploy.
- A Project workflow that runs on pushes or PRs of Thin Factory branches runs code a Build wrote, with every secret that workflow reads.

## Unverified against real Providers

Every test runs against recorded answers. None of these has run against the real Provider yet. The sandbox acceptance run checks each one; until then, treat each as an assumption.

### Linear

- The `issues` filters `number: { in: [Float!] }`, `state: { name: { in } }` and `updatedAt: { gte }` with a `DateTimeOrDuration`, and `pageInfo` paging.
- The `workflowStates` name filter, `issue(id: "KUD-42")` by identifier, and `issueUpdate` with a `stateId`.
- A candidate's `inverseRelations` of type `blocks` as the Issues that block it, and its `children` as its Sub-Issues.
- `history(first: 50)`: its order, and each entry's `createdAt`, `actor` and `toState`.
- A team's `gitAutomationStates`.
- `workflowStateCreate` needing a `color` and taking a `position`, `workflowStateUpdate` with `color` and `position`, a state's `color` and `position` on read, `issueLabelCreate`, and `issueCreate` with `labelIds`.

### GitHub

- A PR's commits read page by page, and `/commits/{sha}/statuses` with `created_at`.
- `actions/runs?head_sha` paging, each run's `updated_at`, and a run's `name` matching `ci_workflows`.
- Linear history `createdAt` compared with a GitHub run's `created_at` for the push-time rule: a clock skew larger than the gap between a Build's In Review move and its push misjudges an Orphaned Build.
- A Thin Factory workflow `push` run for every push to a Thin Factory branch, also while its PR conflicts.
- A PR's `closedAt`.
- The status write probe: GitHub refusing a token without commit statuses write with `403` or `404` before it rejects the invalid state with `422`.
- `rules/branches/<branch>` for a branch that doesn't exist.
- `gh secret list --app actions`.
- The default branch ruleset and the Thin Factory branch ruleset as Install creates them, including the admin role as bypass actor and code owner review.
- Inviting an organization member with `PUT orgs/<org>/memberships/<login>` and its `pending` and `active` states, and `orgs/<org>/members/<login>` answering `204` or `404`.
- A fine-grained token held for the organization's approval: reads of a private repository give `404`, and writes to a public one give `403` or `404`.
- The contents write probe: GitHub refusing a token without contents write with `403` or `404` before it rejects the missing commit with `422`.
- `gh pr create --attach` and `gh pr edit --attach`, and whether the `gh` on GitHub's `ubuntu-latest` runner has it.
- `POST /repos/{repository}/issues/{number}/comments` on a PR with the Builder's token (Owner Decision) and the Reviewer's token (Gate), for the waiting Status Line.

### GitHub Issues

- `ProjectV2ItemStatusChangedEvent` entries in an Issue's timeline, with `since` and `itemTypes`: their `status`, `project` and `createdAt`, and `wasAutomated` being `false` for a change made through the API with a Thin Factory token.
- A Status change on a Project the Step's token can't read, such as a personal Project or another organization's, answered with a null `project`, which the counts skip. GitHub may instead answer with a `FORBIDDEN` error, which fails every caps check until the change is older than 00:00 UTC.
- `includeArchived: false` on an Issue's `projectItems` leaving out its archived items.
- Entries of an Issue's timeline and of a Project's `items` never being null. GitHub nulls an entry when it can't resolve it, along with an error that fails the read unless it is `NOT_FOUND`; a null entry fails the read too, instead of being skipped.
- `items(orderBy: { field: POSITION })` giving the order a Project view shows.
- A fine-grained token with the organization permission Projects write setting `Status` with `updateProjectV2ItemFieldValue`, and an organization holding it for approval.
- `updateProjectV2Field` keeping items' values for each option sent with its `id`.
- An Issue's `blockedBy`, `subIssues(first: 1) { totalCount }` and `projectItems` reads, `addBlockedBy` with `blockingIssueId`, and `addSubIssue`.
- Doctor's write probes: `updateProjectV2ItemFieldValue` with an unknown option refused by its option for a token with Projects write and as `FORBIDDEN` without, and `POST repos/<owner>/<repo>/labels` with an empty name giving `422` or `403`.

### GitHub Actions

- The `schedule` payload's `repository.default_branch`. The checkout falls back to `github.ref` without it.
- The Gate's per-PR and the claimed Build's per-Issue `concurrency.group` expressions. No linter or real run has checked them.
- The workflow's `run-name` built from `inputs` on a `workflow_dispatch` and from the PR title on a PR event, shown as each run's `display_title`.
- The statuses GitHub gives a run waiting on a `concurrency` group, and the `status` filter on `actions/workflows/thin-factory.yml/runs` for `queued`, `in_progress`, `waiting`, `pending` and `requested`. A run waiting with a status outside them looks finished, and the `build` Step's pick call returns its Issue as an Orphaned Build.
- `pull_request_review`'s `pull_request.number` and `workflow_run`'s `pull_requests[0].number`.
- A push with the Builder's token starting the Project's CI and the Thin Factory workflow's `pull_request` run.
- A finished run's `updated_at` changing only on a re-run.
- A `workflow_dispatch` sent with the run's `github.token` starting a run of the Thin Factory workflow, and the run job's own `permissions` granting `actions: write`.
- A step's outputs written to `GITHUB_OUTPUT` before it fails reaching the next step's `if`, so a failed Owner Decision or Gate agent still starts the fix.

### Thin Factory versions

- An Upgrade between two Thin Factory versions on a Project with an open Thin Factory PR: the changes it shows, the regenerated workflow, the push's single Gate run, and the deploy key fetching the target. No Thin Factory release exists yet, so the first one is the first target.

### Harnesses

- A real headless run of each Harness with the command and flags `src/agent-run/harness-invocation.ts` builds, logged in with the credential secret the generated workflow passes.
