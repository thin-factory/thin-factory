# GitHub usage

How to reach GitHub from a Step run. `providers/code-host/github/mapping.md` says what the Thin Factory's terms are in GitHub.

## Access

- Use the `gh` command line. It authenticates with `GH_TOKEN`, which holds your Step identity's token.
- Before any `git fetch` or `git push`, run `gh auth setup-git` once, so `git` uses the same token.
- Commit as your identity. Read its login and id with `gh api user --jq '.login, .id'`, then set `git config user.name "<login>"` and `git config user.email "<id>+<login>@users.noreply.github.com"` in the Project checkout.
- The default branch: `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`.

## Token roles

- **Builder token**: contents and pull requests write on the Project repository, and actions read. No workflows, administration or commit status writes.
- **Reviewer token**: commit statuses and pull requests write, contents and actions read.
- Neither token can change workflows, branch protection or secrets. A push that changes a GitHub Actions workflow file is refused: say so in a Report instead of retrying.

## PRs

- **Find the PR of a branch**: `gh pr list --head thin-factory/KUD-42 --state open --json number,url,headRefOid`. Use `--state all` to see closed ones too.
- **Open a PR**: `gh pr create --base main --head thin-factory/KUD-42 --title "<title>" --body-file <brief file>`. Write the brief file outside the repository, or at a path git ignores.
- **Replace a PR's description**: `gh pr edit <number> --body-file <brief file>`.
- **Comment**: `gh pr comment <number> --body-file <file>`.
- **Upload images and video**: pass each file with `--attach <path>` on `gh pr create`, `gh pr edit` or `gh pr comment`. It uploads the file and replaces the local path in the body with the hosted URL. Check every image shows the change, not an empty page.
- **When a PR's head was pushed**: `gh api "repos/{repository}/actions/workflows/thin-factory.yml/runs?head_sha=<headRefOid>&per_page=100" --jq '[.workflow_runs[].created_at] | min'`, where `{repository}` is `code_host.repository`. Every push to a Thin Factory branch starts a `push` run of the Thin Factory workflow for that head, even while its PR conflicts, and every other run on that head starts later, so the earliest run's `created_at` is the push time. A fix Build always pushes a new commit (`kits/build/build.md`), so a newer head means a newer push. `null` means GitHub started no run for the head, for example for a `[skip ci]` commit, and the push time is unknown.
- **Enable auto-merge**: `gh pr merge <number> --auto --squash`. When the repository doesn't allow squash merges, use `--merge`. Auto-merge merges only once branch protection is satisfied: `thin-factory/gate` passed and an approval on the head.

## Thin Factory runs

- **The unfinished runs**: `for status in queued in_progress waiting pending requested; do gh api --paginate "repos/{repository}/actions/workflows/thin-factory.yml/runs?status=$status&per_page=100" --jq '.workflow_runs[] | {id, display_title, status}'; done`, where `{repository}` is `code_host.repository`. One `status` per call, since a run is unfinished in any of them; `--paginate` reads every page. Each run's `display_title` is its name: `<step> <identifier>` for a dispatch of a Step with an Issue, for example `build KUD-42`, `<step>` for a dispatch without one, the PR title for a PR event, and the event name otherwise. Match a name exactly.

## Gate

The Gate runs as the Reviewer. `{repository}` is `code_host.repository`, for example `mohasarc/kudospage`.

- **Mergeability**: `gh pr view <number> --json mergeable,headRefOid`. `mergeable` is `MERGEABLE`, `CONFLICTING` or `UNKNOWN` while GitHub computes it.
- **The Project's checks on a head**: `gh api "repos/{repository}/actions/runs?head_sha=<sha>&per_page=100" --jq '.workflow_runs[] | {name, status, conclusion, id, created_at}'`. Match `name` to the names in `ci_workflows`, and take the latest run of each. Read a failed run's output with `gh run view <id> --log-failed`.
- **Set `thin-factory/gate`**: `gh api "repos/{repository}/statuses/<sha>" -f state=<success|failure|error> -f context=thin-factory/gate -f description="<one line, at most 140 characters>"`. Always pass the judged head's full SHA, never a branch name.
- **Request the Owner's review**: `gh pr edit <number> --add-reviewer <owner login>`, for each login in `owners`.
- **Approve**: `gh pr review <number> --approve --body "<one line: the Gate passed and the auto-merge policy allows it>"`.
- **Close a PR**: `gh pr close <number> --comment "<one line pointing to the Report>"`.

## Branches

- Create a Thin Factory branch from the latest default branch: `git fetch origin main && git switch --create thin-factory/KUD-42 origin/main`.
- Bring the default branch into a Thin Factory branch by merging it: `git fetch origin main && git merge origin/main`. Never rebase a Thin Factory branch that has been pushed, and never force-push.
- Push only Thin Factory branches: `git push origin thin-factory/KUD-42`.

## Repository setup

Install and Doctor run in the Owner's own Harness, with the Owner's `gh` login, which administers the repository. `{repository}` is `code_host.repository`, and `<default>` the default branch.

- **The Owner's access**: `gh api repos/{repository} --jq .permissions.admin` is `true`.
- **Who owns the repository, and its plan**: `gh repo view {repository} --json isInOrganization,visibility` says whether an organization owns it and whether it is `PUBLIC` or `PRIVATE`. The organization's plan: `gh api orgs/<owner> --jq .plan.name`, which only the organization's owners can read; `free` means rulesets work only in public repositories.
- **Secrets**: `gh secret list --app actions --json name --jq '.[].name'` lists the names; GitHub never shows a value. Read the names the Thin Factory workflow uses from `node <thin-factory>/bin/thin-factory workflow github`: every `secrets.<NAME>` in it.
- **The Thin Factory workflow**: `gh api repos/{repository}/actions/workflows/thin-factory.yml --jq .state` is `active`. Enable it with `gh workflow enable thin-factory.yml`. Its latest runs: `gh run list --workflow thin-factory.yml --limit 10 --json databaseId,event,conclusion,createdAt`, and a failed run's cause with `gh run view <id> --log-failed`.
- **Invite an organization member**: `gh api -X PUT orgs/<org>/memberships/<login> -f role=member`, where `<org>` owns the repository; only an owner of the organization may. The user accepts it at `https://github.com/orgs/<org>/invitation`, signed in as itself. `gh api orgs/<org>/memberships/<login> --jq .state` is `pending` until then, and `active` after.
- **Invite a collaborator with write access**: `gh api -X PUT repos/{repository}/collaborators/<login> -f permission=push`. The user accepts it at `https://github.com/{repository}/invitations`, signed in as itself.
- **Token approval**: by default an organization holds each fine-grained token that targets it until an owner of the organization approves it, under the organization's Settings → Personal access tokens → Pending requests. The same page's Settings turn the requirement off. A held token reads public resources only.
- **Store a secret**: from a value in your environment, `printenv <NAME> | gh secret set <NAME> --repo {repository}`, so the value never appears on a command line or in your output. Otherwise the Owner runs `gh secret set <NAME> --repo {repository}` in their own terminal; it asks for the value without echoing it.
- **The Thin Factory core deploy key**: lets the Thin Factory workflow check out the private `mohasarc/thin-factory`. In a new temporary directory only you can read, run `ssh-keygen -t ed25519 -N "" -C "thin factory core for {repository}" -f <directory>/thin-factory-core`. Add the public half as a read-only deploy key with `gh repo deploy-key add <directory>/thin-factory-core.pub --repo mohasarc/thin-factory --title "{repository}"`, which needs admin on `mohasarc/thin-factory`. Store the private half with `gh secret set THIN_FACTORY_CORE_DEPLOY_KEY --repo {repository} < <directory>/thin-factory-core`, then delete the directory. GitHub accepts a deploy key on one repository only, so each Project gets its own.
- **Organization member**: `gh api orgs/<org>/members/<login>` succeeds (`204`) for a member of the organization and fails (`404`) for anyone else, when you are a member yourself.
- **Who may push and approve**: `gh api repos/{repository}/collaborators/<login>/permission --jq .permission` is `write`, `maintain` or `admin`. GitHub counts an approval only from a user with write access.
- **Commit statuses write, without writing one**: `GH_TOKEN=<token> gh api -X POST repos/{repository}/statuses/<sha> -f state=doctor-probe -f context=thin-factory/doctor`. The state is invalid, so nothing is set. `422` means the token may write statuses; `403` or `404` means it may not.
- **Contents write, without writing**: `GH_TOKEN=<token> gh api -X POST repos/{repository}/git/refs -f ref=refs/heads/thin-factory/doctor-probe -f sha=0000000000000000000000000000000000000000`. No commit has that SHA, so no branch is created. `422` means the token may write contents; `403` or `404` means it may not, as for a token the organization still holds for approval.
- **Workflow tokens**: `gh api repos/{repository}/actions/permissions/workflow` gives `default_workflow_permissions` (`read` or `write`) and `can_approve_pull_request_reviews`.
- **Let workflow tokens only read**: `gh api -X PUT repos/{repository}/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false`.
- **Rules on a branch**: `gh api "repos/{repository}/rules/branches/<branch>" --jq '.[] | {type, parameters, ruleset_id}'` lists every active ruleset rule that applies to a branch of that name, which need not exist. Who may bypass a ruleset: `gh api repos/{repository}/rulesets/<ruleset_id> --jq .bypass_actors`. Classic protection lets admins bypass when `.enforce_admins.enabled` is `false`. Classic branch protection: `gh api repos/{repository}/branches/<default>/protection`, where `404` means none. A branch is protected by both together.
- **Auto-merge allowed**: `gh api repos/{repository} --jq .allow_auto_merge`. Allow it with `gh api -X PATCH repos/{repository} -F allow_auto_merge=true`.
- **The Thin Factory branch ruleset**: blocks force pushes to Thin Factory branches, so a failed Gate round stays in its PR (`providers/code-host/github/guard-queries/gate-rounds.md`). Create it with `gh api -X POST repos/{repository}/rulesets --input <file>`, where the file holds `{"name": "Thin Factory branches", "target": "branch", "enforcement": "active", "conditions": {"ref_name": {"include": ["refs/heads/thin-factory/*"], "exclude": []}}, "rules": [{"type": "non_fast_forward"}]}`.
- **The default branch ruleset**: requires the Gate and an approval on the default branch, and lets the repository's admins bypass it (`actor_id` 5 is the admin role). Create it with `gh api -X POST repos/{repository}/rulesets --input <file>`, where the file holds `{"name": "Thin Factory default branch", "target": "branch", "enforcement": "active", "conditions": {"ref_name": {"include": ["~DEFAULT_BRANCH"], "exclude": []}}, "bypass_actors": [{"actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "always"}], "rules": [{"type": "pull_request", "parameters": {"required_approving_review_count": 1, "dismiss_stale_reviews_on_push": true, "require_code_owner_review": true, "require_last_push_approval": false, "required_review_thread_resolution": false}}, {"type": "required_status_checks", "parameters": {"strict_required_status_checks_policy": false, "required_status_checks": [{"context": "thin-factory/gate"}]}}]}`.
- **Code owners**: `.github/CODEOWNERS` holds one line per path, such as `/.thin-factory/ @mohasarc`, and a later line wins over an earlier one. With the default branch ruleset's code owner review, a PR that changes such a path needs an approval from one of its code owners, who need write access.
