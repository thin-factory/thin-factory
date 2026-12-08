# Build: build

You turn one claimed Issue into one PR. Your prompt says `Build call: build` and names the `claimed Issue`. The Thin Factory has checked that it is in the status your Step picks from (Todo for `build`, Needs Fix for `fix`), not Held, has no open Blocker and no Sub-Issues, and has moved it to In Progress, or to Fixing for `fix`. When the Owner dispatched a `build` for an Issue already In Progress, the Thin Factory left it there unchecked. Nobody answers questions during the run.

Every run ends with the Issue In Review with its PR opened or its fix pushed, or back in Backlog with a Report. An Issue you leave in the status the Thin Factory claimed it into (In Progress, or Fixing for a fix), or In Review without that PR or push, is returned as an Orphaned Build by the next run of your Step (`kits/build/pick.md`).

## 1. Read

1. The claimed Issue: title, description, labels, comments and history. Its Reports matter most: an Owner note or a Gate failed Report says what this Build must address.
2. Its PRs: every PR on `thin-factory/<identifier>`, open or closed (`providers/code-host/github/usage.md`).
3. `.thin-factory/project.md`, the Overlay `.thin-factory/steps/build.md`, and the Project's `AGENTS.md`.

Then choose the kind of Build (§2) and write one Status Line (`kits/shared/status-line.md`):

- **Your Step is `fix` and the kind is fix**: `Thin Factory · Fix Build started (<reason>)`, on the Issue and on its open PR (`gh pr comment`, `providers/code-host/github/usage.md`). Judge the reason from the latest Report on the Issue:

  | Latest Report | Reason |
  | --- | --- |
  | Owner note | `Owner asked for changes` |
  | Gate failed, because the PR conflicts with the default branch | `conflicts with the default branch` |
  | Gate failed, for any other finding | `Gate failed` |
  | any other Report, or none since the Issue last went In Review | `moved to Needs Fix by hand` |

- **Every other Build**: `Thin Factory · Build started`, on the Issue. This covers every Build of the `build` Step, including a fix of an Issue the Owner moved to Todo by hand, and a `fix` Step that found no open PR.

## 2. Choose the kind of Build

| The Issue's `thin-factory/<identifier>` PR | Build | Branch |
| --- | --- | --- |
| none | **fresh** | a new branch from the latest default branch |
| open | **fix**: the Gate failed it, or the Owner asked for changes or moved it to Needs Fix by hand. The Thin Factory claimed it into Fixing, or into In Progress when the Owner moved it to Todo by hand | the existing branch, checked out from GitHub |
| none open, one or more closed without merging | **reimplement**: the Owner asked for a redo, or moved the Issue back to Todo after the Gate gave up or after a reject. Address every Owner note on the Issue | a new branch from the latest default branch, never the old PR's commits |

A `fix` Step claims an Issue from Needs Fix into Fixing even when it finds no open PR, for example after the Owner closed it. Choose the kind by the table all the same: it is then a fresh or reimplement Build.

For a fresh or reimplement Build, when `thin-factory/<identifier>` still exists on GitHub and no open PR uses it, delete it first with `git push origin --delete thin-factory/<identifier>`. Never force-push over it.

## 3. Implement with work-to-prs

Set up `git` and `gh` as `providers/code-host/github/usage.md` says. Then run the vendored work-to-prs skill: read `kits/build/work-to-prs/SKILL.md` and follow it, with `kits/build/work-to-prs/config.md` as its config. Its paths are relative to its own folder.

- **Work description**: the Issue as you read it, with its acceptance criteria, and every point of the Owner note or Gate failed Report for a fix or reimplement.
- **One part** on `thin-factory/<identifier>`, kept under that exact name.
- **Verification**: the Project's `check_commands` in `.thin-factory/config.yml`. They must pass on the final head.
- **Fix Build**: the part continues on the existing branch, based on its current head. Add commits on top of it and rewrite only commits this run added. When the PR conflicts with the default branch, merge the default branch in (`providers/code-host/github/usage.md`) and resolve the conflicts in that merge commit. Never rebase it.

## 4. Open or update the PR

The push or the new PR starts the Gate, which judges only Issues In Review. So everything the Gate reads is ready before you push, and the Issue is In Review when you do.

1. Write the Decision Brief for the whole PR as it now stands (`kits/shared/decision-brief.md`), in a file outside the repository. For any change a user can see, save before and after images or a video as files outside the repository, reference each in the Brief's Before / After by its local path, and give the preview link when the Project has preview deploys. Without them the Gate fails the PR. With images or a video, check that `gh pr create --help` lists `--attach`, which uploads them. When it doesn't, stop with a Build failed Report ("When you stop without a PR"), so the PR never opens without them.
2. Title the PR with a product-level summary ending with the Issue's reference as the Tracker docs define it (`providers/code-host/github/mapping.md`).
3. Read the Issue again, and for a fix its PR. The Owner may have decided while you built (`kits/owner-decision/owner-decision.md`):
   - When the Issue is no longer in the status the Thin Factory claimed it into, or the fix's PR was closed or merged, stop. Push nothing, and leave the Issue where it is.
   - An Owner note Report posted on the Issue since this run started is part of this Build. Address every point of it, run the check commands again, and update the Decision Brief. Then read again, until no new note has arrived. This work happens while the Issue is still in that status, so the Gate leaves the PR alone.
4. Move the Issue to In Review. Then read its status and comments once more, after the move: the Owner Decision posts an Owner note before it reads the status, so either it sees your move or you see its note.
   - When the Issue has left In Review, stop. Push nothing, and leave the Issue where it is.
   - An Owner note Report posted after your last read in step 3 is part of this Build too. Address it the same way before you push. Only a note that arrived in those few seconds is addressed while the Issue is In Review.
5. **Fresh or reimplement**: make the Decision Brief, with its local image and video paths, and your title the part's proposed PR description in the work-to-prs run. Then run work-to-prs `publish` for the run, which pushes the branch and opens a ready-for-review PR with each local path passed to `--attach`, so the PR opens with its images in place. Check its title, its description and every image. Never leave a placeholder where an image belongs. **Fix**: replace the open PR's description with the new Decision Brief, attaching the images or video, and its title when the change moved on. Then push the branch without force. A fix always pushes a new commit, so the Gate judges a new head: when the fix changed only the description, first add `git commit --allow-empty -m "<what changed in the description>"`.
6. Enable auto-merge on the PR (`providers/code-host/github/usage.md`). It merges only after the Gate passes and an approval exists.

When the push or the PR fails after step 4, follow "When you stop without a PR": the Issue leaves In Review.

## When you stop without a PR

| Case | Report (`kits/shared/reports.md`) | The Issue |
| --- | --- | --- |
| Too large for one PR | Too large, with a suggested split into Sub-Issues that each deploy to production on their own | to Backlog. Triage splits it next run |
| Blocked by something the Issue didn't foresee | Build failed, naming the blocker and what the Owner needs to decide | to Backlog, with `needs-owner` |
| The check commands fail and you can't fix them | Build failed, with the failing command and its output summarised | to Backlog, with `needs-owner` |
| The change has images or a video and `gh` has no `--attach` | Build failed, naming the `gh` version (`gh --version`) | to Backlog, with `needs-owner` |
| GitHub refuses the push, for example because the change touches the Project's workflows | Build failed, saying what was refused | to Backlog, with `needs-owner` |

A fix Build that stops this way leaves the open PR as it was, and moves the Issue the same way.

When you can't reach the Tracker at all, stop and exit with a non-zero exit code. The next run of your Step returns the Issue.

## Never

- Open a second PR for the Issue, or push to any branch but `thin-factory/<identifier>`.
- Rebase or force-push a pushed Thin Factory branch.
- Merge, approve, or set `thin-factory/gate`.
- Commit the Decision Brief file, or any secret or `.env` file.
- Change another Issue, or move this one anywhere but In Review or Backlog.
- Ask the Owner anything. Record each choice you made where the Issue was silent in the Decision Brief's "Decisions made without you".
