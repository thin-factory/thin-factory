# GitHub usage

How to reach GitHub from a Step run. `providers/github/mapping.md` says what the Factory's terms are in GitHub.

## Access

- Use the `gh` command line. It authenticates with `GH_TOKEN`, which holds your Step identity's token.
- Before any `git fetch` or `git push`, run `gh auth setup-git` once, so `git` uses the same token.
- Commit as your identity. Read its login and id with `gh api user --jq '.login, .id'`, then set `git config user.name "<login>"` and `git config user.email "<id>+<login>@users.noreply.github.com"` in the Project checkout.
- The default branch: `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`.

## Token roles

- **Builder token**: contents and pull requests write on the Project repository. No workflows, administration or commit statuses.
- **Reviewer token**: commit statuses and pull requests write, contents read.
- Neither token can change workflows, branch protection or secrets. A push that changes a GitHub Actions workflow file is refused: say so in a Report instead of retrying.

## PRs

- **Find the PR of a branch**: `gh pr list --head factory/KUD-42 --state open --json number,url,headRefOid`. Use `--state all` to see closed ones too.
- **Open a PR**: `gh pr create --base main --head factory/KUD-42 --title "<title>" --body-file <brief file>`. Write the brief file outside the repository, or at a path git ignores.
- **Replace a PR's description**: `gh pr edit <number> --body-file <brief file>`.
- **Comment**: `gh pr comment <number> --body-file <file>`.
- **Upload images and video**: pass each file with `--attach <path>` on `gh pr create`, `gh pr edit` or `gh pr comment`. It uploads the file and replaces the local path in the body with the hosted URL. Check every image shows the change, not an empty page.
- **Enable auto-merge**: `gh pr merge <number> --auto --squash`. When the repository doesn't allow squash merges, use `--merge`. Auto-merge merges only once branch protection is satisfied: `factory/gate` passed and an approval on the head.

## Branches

- Create a Factory branch from the latest default branch: `git fetch origin main && git switch --create factory/KUD-42 origin/main`.
- Bring the default branch into a Factory branch by merging it: `git fetch origin main && git merge origin/main`. Never rebase a Factory branch that has been pushed, and never force-push.
- Push only Factory branches: `git push origin factory/KUD-42`.
