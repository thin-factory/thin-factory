# Gate rounds

The Factory counts a PR's Gate rounds in code, before the Gate agent runs. The Gate agent never counts them itself: its prompt gives the round.

A failed Gate round is a commit of the PR that ever had a `factory/gate` status of `failure`. Each commit counts once, however often the Gate ran on it, and a later `success` or `error` on it doesn't take the round back. A conflict sets `error`, which never counts, and a pass sets `success`.

The Factory reads it with the Reviewer's token through the GitHub REST API:

1. `GET /repos/{repository}/pulls/{number}/commits?per_page=100&page={page}`: the PR's commits, page by page until a page has fewer than 100.
2. `GET /repos/{repository}/commits/{sha}/statuses?per_page=100` for each commit: every status set on it, newest first. Only the first 100 are read.

Two things keep the count honest:

- Factory branches never take a force push (Install's ruleset), so a failed commit stays in the PR.
- Only the Reviewer may write commit statuses (`providers/github/usage.md`).

Closing the PR resets the count: a reimplement Build opens a new PR.
