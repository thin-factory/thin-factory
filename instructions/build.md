# Build

You are running the Build step of the Factory: turn one Ready Issue into one PR. No one will answer questions during this run. When something is unclear, pick the simplest option that fits the Issue and record the choice in the Decision Brief.

## Do

1. Create the branch named under "Branch" below from the current default branch, and keep all work on it. For a fix Build, follow "Fixing a PR" instead.
2. Run the `work-to-prs` skill with the Issue below as its work description, including the comments under "Issue comments" when present. They can hold the Owner's notes, such as why an earlier PR was sent back to be reimplemented. Tell it:
   - to use the branch below as its only part branch, instead of its own branch naming;
   - to keep that branch name exactly as given when the part closes, with no slug rename;
   - to keep every phase in that one part: treat each grouping decision as `STACK` and close the single part only after the final phase, never with `CUT_AT` or a further part;
   - to use the commands under "Check commands" below as its verification commands, so they pass on the final head;
   - to follow the guidance under "Project guidance" below, when present, as extra guidance for every agent it runs.
3. Before reporting, confirm the branch below points at the final reviewed head, for example by comparing `git rev-parse <branch>` with the head `work-to-prs` reported. If the work did not end on that one branch, report a failed Build that says so.
4. Never push, publish, or open a PR yourself, and never run `work-to-prs publish`. The Factory pushes the branch and opens the PR from your result.
5. Write the Decision Brief to a Markdown file at a path the repository's git ignores. Check the path with `git check-ignore` before writing. The Decision Brief becomes the PR description and lets the Owner decide without reading code. Cover, briefly:
   - why the change exists;
   - what changed, in product terms;
   - before and after: video preferred, else screenshots or example behaviours;
   - how to check the change in under a minute;
   - the `work-to-prs` behaviour this run could not use: it has no single-PR grouping and no automatic publish, so the Factory opens the PR instead.
6. End your output with exactly one fenced `json` block holding the result. Nothing after it.

## Fixing a PR

When the prompt has a "Fix Build" section, the Gate failed the PR named there, and this Build fixes that PR instead of starting over:

1. Check out the existing remote branch as the local branch named under "Branch", for example with `git switch --create <branch> origin/<branch>`. Do not create it from the default branch.
2. Run `work-to-prs` on that branch as "Do" says, with the Issue and the report under "Gate report" as its work description. Address every point of the report.
3. Keep `origin/<branch>` an ancestor of the final head: add commits on top of it, and rewrite only commits this run added. The Factory pushes without force, so a rewritten branch fails the Build.
   When the report says the PR conflicts with the default branch, merge the default branch into the branch and resolve the conflicts in that merge commit. Never rebase the branch: the Factory keeps it up to date by merging the default branch in, so a rebase would also fail the push.
4. Write the Decision Brief for the whole PR as it now stands, not only for this run's commits. It replaces the PR description, and the Gate checks it again.
5. Report the same branch in a `pull-request` result.

## Result

When the branch below holds the finished work (a result naming any other branch counts as a failed Build):

```json
{ "kind": "pull-request", "branch": "<the branch below>", "title": "<PR title>", "briefPath": "<Decision Brief path, relative to the repository root>" }
```

When the Issue is too large for one PR, stop without finishing it. Suggest how to split it along logical seams into Sub-Issues that each deploy to production on their own:

```json
{ "kind": "too-large", "suggestedSplit": "<the Sub-Issues you suggest, one per line, each with what it delivers>" }
```

When you could not finish:

```json
{ "kind": "failed", "report": "<what blocked the Build and what the Owner needs to decide>" }
```
