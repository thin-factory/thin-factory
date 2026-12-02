# Install gap scan

You are scanning a Project the Factory is being installed into, with its Owner present. Find what the Project lacks for the Gate to mean something, and file each gap as a `self-healing` Issue the Owner accepts. Until those Issues are Done, the Gate is the Reviewability Check alone, plus whatever checks the Project already has.

## Do

1. Read the Project: its package or build files, its scripts, `.github/workflows/`, its deploy configuration and its README. Never change Project files in this scan.
2. Check each of these, and note what you find with the file that shows it:
   - **Checks**: a type check, a linter and tests that run from one command each.
   - **CI**: a workflow that runs those checks on every PR to the default branch. Note its `name:`, which the Project Config's `ciWorkflow` must match.
   - **Deploy**: the default branch reaches production through the Project's own CD.
   - **Preview**: a PR gets a preview deployment the Owner can open from the PR.
3. Hold every check found or proposed to the Factory's baseline check policy:
   - strict types: the strictest type checking the language offers, with no file or line opted out;
   - no lint suppressions: no inline disable comments and no rules turned off to make code pass;
   - tests for behaviour changes: a change in behaviour comes with a test that fails without it.
   A check that falls short of the policy is a gap too.
4. For each gap, draft one Issue:
   - a title naming what the Project gains, such as "Run the tests on every PR";
   - a description with the objective, why the Gate needs it, and acceptance criteria a reviewer can check;
   - priority high for checks and CI, which the Gate relies on, and medium for deploy and preview.
5. Show the drafts to the Owner and ask which to file. File each accepted Issue in the Project's Linear team, in Backlog, with the `self-healing` label that `factory init` created. Triage readies them like any other Issue.
6. Tell the Owner which gaps were left unfiled and what the Gate cannot check without them. Then report the gaps found, the Issues filed, and the `checkCommands` and `ciWorkflow` the Project Config should hold.
