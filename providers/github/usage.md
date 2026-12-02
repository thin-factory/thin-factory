# GitHub usage

How to reach GitHub from a Step run. `providers/github/mapping.md` says what the Factory's terms are in GitHub.

## Access

- Use the `gh` command line. It authenticates with `GH_TOKEN`, which holds your Step identity's token.
- Before any `git fetch` or `git push`, run `gh auth setup-git` once, so `git` uses the same token.
- Commit as your identity. Read its login and id with `gh api user --jq '.login, .id'`, then set `git config user.name "<login>"` and `git config user.email "<id>+<login>@users.noreply.github.com"` in the Project checkout.
- The default branch: `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`.

## Token roles

- **Builder token**: contents and pull requests write on the Project repository, and commit statuses read. No workflows, administration or commit status writes.
- **Reviewer token**: commit statuses and pull requests write, contents and actions read.
- Neither token can change workflows, branch protection or secrets. A push that changes a GitHub Actions workflow file is refused: say so in a Report instead of retrying.

## PRs

- **Find the PR of a branch**: `gh pr list --head factory/KUD-42 --state open --json number,url,headRefOid`. Use `--state all` to see closed ones too.
- **Open a PR**: `gh pr create --base main --head factory/KUD-42 --title "<title>" --body-file <brief file>`. Write the brief file outside the repository, or at a path git ignores.
- **Replace a PR's description**: `gh pr edit <number> --body-file <brief file>`.
- **Comment**: `gh pr comment <number> --body-file <file>`.
- **Upload images and video**: pass each file with `--attach <path>` on `gh pr create`, `gh pr edit` or `gh pr comment`. It uploads the file and replaces the local path in the body with the hosted URL. Check every image shows the change, not an empty page.
- **The latest Gate result on a PR's head**: `gh api "repos/{repository}/commits/<headRefOid>/statuses?per_page=100" --jq 'first(.[] | select(.context == "factory/gate")) | {state, created_at}'`, where `{repository}` is `code_host.repository`. Statuses come newest first. No output means the Gate has set none on that head.
- **Enable auto-merge**: `gh pr merge <number> --auto --squash`. When the repository doesn't allow squash merges, use `--merge`. Auto-merge merges only once branch protection is satisfied: `factory/gate` passed and an approval on the head.

## Gate

The Gate runs as the Reviewer. `{repository}` is `code_host.repository`, for example `mohasarc/kudospage`.

- **Mergeability**: `gh pr view <number> --json mergeable,headRefOid`. `mergeable` is `MERGEABLE`, `CONFLICTING` or `UNKNOWN` while GitHub computes it.
- **The Project's checks on a head**: `gh api "repos/{repository}/actions/runs?head_sha=<sha>&per_page=100" --jq '.workflow_runs[] | {name, status, conclusion, id, created_at}'`. Match `name` to the names in `ci_workflows`, and take the latest run of each. Read a failed run's output with `gh run view <id> --log-failed`.
- **Set `factory/gate`**: `gh api "repos/{repository}/statuses/<sha>" -f state=<success|failure|error> -f context=factory/gate -f description="<one line, at most 140 characters>"`. Always pass the judged head's full SHA, never a branch name.
- **Request the Owner's review**: `gh pr edit <number> --add-reviewer <owner login>`, for each login in `owners`.
- **Approve**: `gh pr review <number> --approve --body "<one line: the Gate passed and the auto-merge policy allows it>"`.
- **Close a PR**: `gh pr close <number> --comment "<one line pointing to the Report>"`.

## Branches

- Create a Factory branch from the latest default branch: `git fetch origin main && git switch --create factory/KUD-42 origin/main`.
- Bring the default branch into a Factory branch by merging it: `git fetch origin main && git merge origin/main`. Never rebase a Factory branch that has been pushed, and never force-push.
- Push only Factory branches: `git push origin factory/KUD-42`.
