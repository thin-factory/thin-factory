# Known limits of the MVP

What the Factory does not handle yet, and what has only run against fakes. Read it before installing the Factory into a Project, and recheck an item before relying on it. Terms: `GLOSSARY.md`.

## Known limits

### Owner Decision

- An approve given before the Gate passes is dropped. The Factory comments "Approve again once the Gate passes" on the PR, and the Owner must approve again after the pass. A Gate pass does not rerun the Owner Decision.
- That waiting comment repeats on every event that runs the Owner Decision while the approve stands on a head the Gate has not passed.
- An Owner's close is acted on only while the Issue is In Review. A close while it is Ready makes the next Build start fresh and redo the work; a close while it is Building lets the fix Build push to the closed PR and set the Issue In Review, where it holds an In Review slot until the Owner moves it.
- An Owner close after a `/reimplement`, with no other Owner Decision between them, reimplements instead of rejecting: the command wins.
- A `/reimplement` sent while the Issue is not In Review, for example during a fix Build, gets no reply. It is not tied to a head, so the next event that runs the Owner Decision once the Issue is back In Review (any review, any `/` comment, a close) reimplements the PR without the Owner confirming again.
- A `/reimplement` or `/reject` comment must start with `/`. A leading space or newline hides it.
- A rerun of a reimplement after a partial failure posts the Owner's note on the Issue a second time.
- Owners are matched by GitHub login, ignoring case. Every other login's reviews, comments and closes are ignored.

### Triage

- Triage ranks are absolute Linear `sortOrder` values that the agent picks while seeing only the Backlog, so they compare only among Issues ranked in the same Triage. An Issue readied today with rank 1 goes ahead of Issues of the same priority readied on earlier days.
- Ready Issues are not re-ranked. An Issue the Owner moves to Ready by hand keeps Linear's own `sortOrder`, which is not on the agent's 1, 2, … scale.
- Triage overrides the Owner's manual Backlog order whenever the agent proposes a different rank.
- Triage never readies an Issue with `needs-owner`. The Owner removes the label, or moves the Issue to Ready by hand.
- A label the guidance names that exists only at workspace level in Linear is skipped and named in the run comment.

### Build and Gate

- A failed Build (not too large) returns its Issue to Backlog with `needs-owner`. The design names `needs-owner` only for Blockers and the third failed Gate round.
- A too-large Build only posts its suggested split. It creates no Sub-Issues.
- A fresh Build force-pushes `factory/<identifier>` without a lease, replacing whatever an earlier failed Build or a closed PR left on that branch.
- A failed Reviewability Check run (the agent job failed or handed off nothing) counts as a Gate failure and a Gate round.
- For a Project without CI, the Gate runs on `pull_request_target`. Its `start` can read the Issue before Build `finish` sets it In Review, and then ignores that head.
- A Project CI run cancelled by its own `cancel-in-progress` concurrency counts as a failed check.
- A failed write of a Build's run comment, after its Issue went back In Review, costs one Gate round: the next Gate failure counts in the previous Build cycle.
- Returning an Issue to Ready while its PR is open starts a fix Build that keeps counting the PR's Gate rounds. To reset the rounds, close the PR first.
- On the third failed Gate round the Issue goes to Backlog with `needs-owner` before the PR is closed. If closing fails, the PR stays open although the run comment says it is closed; the Gate job fails, which shows it.
- When the Issue's Status changes between Gate `start` and `finish`, the Gate records nothing, not even a run comment.
- Fork PRs are ignored.
- An Issue left in Building because a `finish` job itself failed (for example a Linear outage) stays there until the Owner moves it.
- The Decision Brief path the Build agent reports must stay inside the Project and be a regular file. A file the Build itself wrote inside the Project, such as a `.env`, can still become the PR description.

### Main moved

- `factory-main-moved.yml` triggers on pushes to `main`. A Project whose default branch has another name must rename it in the template.
- An Issue in Building is skipped. A PR whose fix Build was running when main moved keeps the old base until main moves again, so its Gate can pass and the Owner can approve it against an older main. GitHub's merge then either merges it untested against the new main or fails on a conflict.
- Main moved and a fix Build can race. When main moved pushes first, the fix Build's push fails and its Issue returns to Backlog with `needs-owner`. Once the Owner readies it, the next fix Build still gets the open Gate failure report.
- Merge commits are made as `Factory <factory@users.noreply.github.com>`.
- Merging main can bring `.github/workflows/` changes into a Factory branch. `FACTORY_GITHUB_TOKEN` cannot write workflows, so GitHub may refuse that push. It is reported as a failed update of that PR.
- A Tracker read that throws stops the whole run, not just one PR. So does a failed write of the run comment that records one PR's failed update.

### State and Providers

- State lives only in run comments on Issues. Deleting a run comment changes the Builds/day count and the Gate round count.
- `listIssues` reads the first 250 Issues of a Status. An Issue's labels and blocking relations are read at Linear's default page size of 50.
- A Blocker is read as Done or Canceled from its Linear state type. A Blocker in another open state that is not a Factory Status reads as Backlog.
- `factory init` leaves Linear's own workflow states (such as Todo and In Progress) in the team. Every loop ignores Issues in them.
- The Ready bar and the Decision Brief contract are skeletons (`TODO.md`).
- Provider jobs run the Factory by checking out `mohasarc/factory` at the `FACTORY_REF` repository variable with `FACTORY_GITHUB_TOKEN`, so that token must read the Factory repository. This stands in for a delivery mechanism.

### Secrets (ADR 0003 residual)

- An agent can produce a bad branch, title or Decision Brief for its own Issue. It still needs the Gate and an Owner Decision before it merges.
- An agent job can use the Harness credential and its read-only `GITHUB_TOKEN`.
- PR content and the PR description can try to steer the Reviewability Check. The Owner sees the same description.
- A Project workflow that triggers on `factory/*` pushes or PRs runs agent-written code with every secret it reads.
- An agent job can write Actions cache entries for the default branch, which a Project workflow that restores that cache would use.
- The Triage input artifact holds Backlog titles and descriptions. Anyone with read access to the Project repository can download it for one day.
- The Reviewability Check reads the PR head with the Harness's full tool access. Its instruction, not a sandbox, keeps it from running the PR's code. Code it runs anyway can rewrite the result before the agent job hands it off, so the Gate can record a pass it did not earn. The Owner still decides.
- Provider jobs run actions pinned to mutable major-version tags, not commit SHAs: `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`, `actions/download-artifact@v4` and the third-party `pnpm/action-setup@v4`. A moved or compromised tag runs its code in the same job as `LINEAR_API_KEY` and `FACTORY_GITHUB_TOKEN`, before the Factory's own step.
- Run comments are trusted whoever wrote them. Any member of the Linear team can post a forged Gate pass record for a head, and an Owner approve of that head then merges without a real Gate. The Owner's approve is still needed. Filtering run comments by the Factory's Linear user would close this.

## Unverified against real Providers

Every test runs on fakes or scripted responses. None of these has run against the real Provider.

### Linear

- The queries' shapes: `workflowStates`, `issues` by state id and by team key and number, nested `labels` and `inverseRelations` with `state { name type }`, and `teams` by key.
- The `CommentFilter` on `createdAt`, `body.contains` and the issue's team key or id; pagination of the 250-comment pages; and `comments(filter: { issue: { id } })` returning `createdAt`.
- `issueLabels` filtered by name and team key, `issueAddLabel`, and whether the string `eq` filter ignores case.
- `IssueUpdateInput` accepting `stateId`, `title`, `description`, `priority` (0 to 4) and `sortOrder`.
- That a lower `sortOrder` is higher in the Owner's own order of the Backlog, which the Factory assumes for rank.
- `attachmentCreate` for the PR link, and whether Linear updates an attachment with the same URL.
- `workflowStateCreate` with a team id, name, type and color, and `issueLabelCreate` with a team id and name.
- What `issueLabelCreate` does when a workspace-level label has the same name as a Factory label. `factory init` sees only team labels, so it tries to create the team label anyway.
- Linear's own GitHub automation moving Issues when PRs open or merge. The install interview turns it off.

### GitHub

- Reviews listed oldest first with `submitted_at`, and `issues.listComments` in creation order.
- `issues.get` returning `closed_by` for a PR, and the access `FACTORY_GITHUB_TOKEN` needs for it.
- `pulls.list` filtered by `head` with `state=all`; `pulls.update`; `pulls.merge` pinned to a head SHA.
- `git.deleteRef` with the encoded `heads%2Ffactory%2F…` ref, and its 422 body `Reference does not exist` for a missing branch.
- `actions.listRepoWorkflows` and `actions.listWorkflowRuns` filtered by `head_sha`, and matching `ciWorkflow` to the workflow's `name` (a workflow file without `name:` is listed by its path).
- Pushing with `FACTORY_GITHUB_TOKEN` through `http.extraheader`, and whether that push triggers the Project's CI on the PR, and so the Gate.
- The `gh api` and `gh secret set` commands that `factory init` prints, including the nested `deployment_branch_policy` fields.

### GitHub Actions

- `workflow_run` firing for a run started by a push made with a GitHub App token or fine-grained token.
- `workflow_run.pull_requests` being filled for the Gate and for the Owner review relay.
- The `factory` Environment's branch policy accepting `schedule`, `workflow_dispatch`, `workflow_run`, `issue_comment`, `pull_request_target` and `push` to `main` runs, and rejecting runs on `factory/*`.
- `always()` running `finish` after the agent job was cancelled or timed out, `needs.agent.result` in those cases, and `continue-on-error` on a missing handoff artifact.
- The 1 MB job output limit for `started_build` (long Issue descriptions and comments) and `started_gate`.
- `if: needs.start.outputs.<started value> != ''` skipping the `agent` and `finish` jobs when Build, Gate or Triage `start` idles or ignores the event.
- `fromJSON(...).headSha` in a checkout `ref:`, the artifact include and exclude paths between jobs, and the `started_<step>=$(cat …)` job output line.

### Claude Code

- The `claude -p` JSON output fields, and the prompt arriving on stdin with `--output-format json`.
- Whether the environment allowlist passed to Claude Code holds every variable it needs on a runner. It leaves out `HTTPS_PROXY`, `NO_PROXY` and `NODE_EXTRA_CA_CERTS`, so Claude Code cannot reach its API from a self-hosted runner behind a proxy.
- How `claude -p --permission-mode bypassPermissions` behaves headless: every tool runs without asking, which the instructions alone restrain.
- Whether Claude Code reads Project settings only from its working directory, and never from the PR head checked out beside it.
