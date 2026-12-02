# GitHub mapping

How the Factory's terms map onto GitHub, the Project's Code Host. `providers/github/usage.md` says how to read and change them.

## Repository

The Project's code lives in one GitHub repository, `code_host.repository` in `.factory/config.yml`, for example `mohasarc/kudospage`. Its default branch is the one GitHub names as default; `main` in the examples.

## Factory PRs

- **Factory branch**: `factory/<issue identifier>`, for example `factory/KUD-42`. One branch per Issue, and one open PR per branch.
- **Factory PR**: a PR whose head is a Factory branch in the Project repository itself. A PR from a fork is never a Factory PR, whatever its branch is called. The Factory ignores it.
- **Owner PR**: any other PR. Build and Gate ignore it.
- **PR title**: a product-level summary ending with the Issue identifier, for example `Show testimonial count on the wall header (KUD-42)`.
- **PR description**: the Decision Brief (`kits/shared/decision-brief.md`).
- **Link to the Issue**: the identifier in the branch name, in the title and in the Decision Brief's Why.

## Gate result

The Gate's result is a commit status named `factory/gate` on the PR's head commit:

| Gate result | Commit status state |
| --- | --- |
| passed | `success` |
| failed | `failure` |
| conflicts with the default branch | `error` |

Only the Reviewer identity sets it.

## Identities

| Factory identity | GitHub | Does |
| --- | --- | --- |
| Factory Builder | the user `identities.builder` in `.factory/config.yml` | pushes Factory branches, opens and edits Factory PRs, comments on them, enables auto-merge |
| Factory Reviewer | the user `identities.reviewer` | sets `factory/gate`, comments, approves when the Gate Overlay's auto-merge policy allows, requests the Owner's review |

`GH_TOKEN` holds the token of your Step's identity: the Reviewer's for the Gate, the Builder's for every other Step. The Gate never falls back to the Builder's token: without the Reviewer's secret its `GH_TOKEN` is empty and the Gate refuses to run. GitHub never lets a PR's author approve it, so the Builder cannot approve its own PRs.

## Owners

The Owners are the GitHub users in `owners` in `.factory/config.yml`. A review, comment or close by anyone else is not the Owner's word.
