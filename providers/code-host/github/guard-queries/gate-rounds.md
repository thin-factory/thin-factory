# Gate rounds

The Thin Factory counts a PR's Gate rounds in code, before the Gate agent runs. The Gate agent never counts them itself: its prompt gives the round.

A failed Gate round is a commit of the PR that ever had a `thin-factory/gate` status of `failure`. Each commit counts once, however often the Gate ran on it, and a later `success` or `error` on it doesn't take the round back. A conflict sets `error`, which never counts, and a pass sets `success`.

The Thin Factory reads it with the Reviewer's token through the GitHub REST API:

1. `GET /repos/{repository}/pulls/{number}/commits?per_page=100&page={page}`: the PR's commits, page by page until a page has fewer than 100.
2. `GET /repos/{repository}/commits/{sha}/statuses?per_page=100` for each commit: every status set on it, newest first. Only the first 100 are read.

Two things keep the count honest:

- Thin Factory branches never take a force push (Install's ruleset), so a failed commit stays in the PR.
- Only the Reviewer may write commit statuses (`providers/code-host/github/usage.md`).

Closing the PR resets the count: a reimplement Build opens a new PR.

## CI finished

Each workflow in `ci_workflows` sends its own `checks.completed`. Before counting rounds, the Thin Factory checks the PR head and waits for the next completion unless every listed workflow has finished on it. A listed workflow is unfinished while it has no run on the head, while any of its runs there (a `push` and a `pull_request` run, say) is not `completed`, or when its latest run was cancelled. It reads:

1. `GET /repos/{repository}/pulls/{number}`: the head SHA and branch.
2. `GET /repos/{repository}/actions/runs?head_sha={sha}&per_page=100&page={page}`: the head's workflow runs, page by page, matched to `ci_workflows` by `name`.

A listed workflow that never runs on a Thin Factory PR (for example one filtered by paths) keeps the Gate waiting. List only workflows that run on every PR.

## Already judged

Each CI workflow, a CI re-run and queued Gate runs can all bring the same head back. The Thin Factory skips the Gate when the head already has a `thin-factory/gate` `success` or `failure` created at or after the time every listed workflow's runs on it last finished (`updated_at`), or any such status when no workflows are listed. An Owner's `dispatch` for the PR judges it again. It reads `GET /repos/{repository}/commits/{sha}/statuses?per_page=100` for the head.
