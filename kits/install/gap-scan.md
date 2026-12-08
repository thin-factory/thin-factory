# Install gap scan

You run this inside Install, with the Owner present. Find the guardrails the Project lacks for the Gate to mean something, and file one Issue for each gap the Owner accepts. Until they are Done, the Gate has only the Reviewability Check and the checks the Project already has.

## Look

Read the Project's package or build files, its scripts, `.github/workflows/`, its deploy configuration and its README. Never change a Project file here.

Check each guardrail, and note the file that shows it:

| Guardrail | Present when |
| --- | --- |
| Type check | one command type checks the Project, with the strictest checking its language offers and no file or line opted out |
| Lint | one command lints it, with no inline suppressions and no rule turned off to make code pass |
| Tests | one command runs its tests |
| CI | a workflow runs those commands on every PR to the default branch, with no `paths` filter |
| Preview deploys | each PR gets a preview deployment the Owner can open from the PR |

A check that exists but falls short of its row is a gap too. A Project with no code yet lacks most of them, and each one is still a gap.

## Draft

Draft one Issue per gap, so that Triage can ready it (`kits/shared/ready-bar.md`):

- **Title**: what the Project gains, for example "Run the tests on every PR".
- **Description**: the objective in one sentence, the benefit (what the Gate can check once it is Done), and acceptance criteria a reviewer can confirm from the PR.
- **Priority**: High for the type check, lint, tests and CI, which the Gate relies on. Medium for preview deploys.
- **Labels**: `type:chore` and `source:self-improvement`.
- **Status**: Backlog.

A gap whose fix changes `.github/workflows/`, such as CI or most preview deploys, also gets `owner-held`: the Builder token can't push workflow changes, so the Owner builds it. A new check command reaches every Build only once the Owner adds it to `check_commands`, which no Step changes: say so in the description.

## File

1. Show the drafts as one list, and ask which to file. "All" files every one.
2. File each accepted draft in the Tracker, where `providers/tracker/<tracker.provider>/mapping.md` says the Project's Issues live, with the writes in `providers/tracker/<tracker.provider>/usage.md`.
3. Tell the Owner which gaps stay unfiled, and what the Gate can't check without them.
