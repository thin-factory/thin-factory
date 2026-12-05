# GitHub mapping

How the Thin Factory's terms map onto GitHub, the Project's Code Host. `providers/code-host/github/usage.md` says how to read and change them.

## Repository

The Project's code lives in one GitHub repository, `code_host.repository` in `.thin-factory/config.yml`, for example `mohasarc/kudospage`. Its default branch is the one GitHub names as default; `main` in the examples.

## Thin Factory PRs

- **Thin Factory branch**: `thin-factory/<identifier>`, with the Issue identifier as the Tracker docs define it. One branch per Issue, and one open PR per branch.
- **Thin Factory PR**: a PR whose head is a Thin Factory branch in the Project repository itself. A PR from a fork is never a Thin Factory PR, whatever its branch is called. The Thin Factory ignores it.
- **Owner PR**: any other PR. Build and Gate ignore it.
- **PR title**: a product-level summary ending with the Issue's reference in a PR title as the Tracker docs define it, for example `Show testimonial count on the wall header (<reference>)`.
- **PR description**: the Decision Brief (`kits/shared/decision-brief.md`).
- **Link to the Issue**: the identifier in the branch name and in the Decision Brief's Why, and the reference in the title.
- **No closing keyword**: a Thin Factory PR's title and description never put a closing keyword (`Closes`, `Fixes`, `Resolves` or another form of them) before an Issue reference. Only the Thin Factory and the Owners move an Issue, never a merge.

## Gate result

The Gate's result is a commit status named `thin-factory/gate` on the PR's head commit:

| Gate result | Commit status state |
| --- | --- |
| passed | `success` |
| failed | `failure` |
| conflicts with the default branch | `error` |

Only the Reviewer identity sets it.

## Identities

| Thin Factory identity | GitHub | Does |
| --- | --- | --- |
| Thin Factory Builder | the user `identities.builder` in `.thin-factory/config.yml` | pushes Thin Factory branches, opens and edits Thin Factory PRs, comments on them, enables auto-merge |
| Thin Factory Reviewer | the user `identities.reviewer` | sets `thin-factory/gate`, comments, approves when the Gate Overlay's auto-merge policy allows, requests the Owner's review |

`GH_TOKEN` holds the token of your Step's identity: the Reviewer's for the Gate, the Builder's for every other Step. The Gate never falls back to the Builder's token: without the Reviewer's secret its `GH_TOKEN` is empty and the Gate refuses to run. GitHub never lets a PR's author approve it, so the Builder cannot approve its own PRs.

## Owners

The Owners are the GitHub users in `owners` in `.thin-factory/config.yml`. A review, comment or close by anyone else is not the Owner's word.
