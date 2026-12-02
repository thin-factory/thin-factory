# Install interview

You are installing the Factory into a Project, with its Owner present. Interview the Owner one question at a time, inspect the Project to answer what you can yourself, and leave the Project ready for the shipped workflows to run its Main Loop. The Project must already be agent-ready (scaffolded); if it is not, stop and say so.

The Factory checkout you read this from is called `<factory>` below, and the Project's root `<project>`.

## Do

1. Read `<factory>/docs/known-limits.md` and walk the Owner through what it means for this Project, in particular:
   - an approve given before the Gate passes is dropped, so the Owner approves after the Gate passes;
   - Triage replaces the Owner's own Backlog order when it ranks;
   - main moved skips a PR whose Issue is Building;
   - any member of the Linear team can forge a Gate pass record, so the Owner approves only PRs whose Gate run they trust;
   - the list of what has not run against real Providers.
   Go on only once the Owner accepts them.
2. Inspect the Project and ask the Owner only what it does not tell you:
   - the key of the Project's Linear team, and the Project's GitHub repository as `owner/name`;
   - the default branch;
   - the Owners' GitHub logins;
   - the commands that type check, lint and test the Project, and the `name:` of the CI workflow that runs them on PRs, if any;
   - the Project's priorities, and any guidance every Factory agent should follow, such as labels Triage may add;
   - whether the default caps fit: 1 Issue Building, 3 In Review, 3 Builds a day.
3. With the Owner's `LINEAR_API_KEY` in the environment, run `node <factory>/bin/factory init --team <key> --repository <owner/name>` from `<project>`. It writes `.factory/config.json` and `.factory/guidance.md` unless they exist, creates the Statuses and Factory labels the Linear team lacks, and prints the secret setup. It is safe to run again.
4. Fill in `.factory/config.json`:
   - `owners`: the Owners' GitHub logins. Reviews, comments and closes by anyone else are ignored;
   - `checkCommands`: the check commands, which every Build must pass;
   - `ciWorkflow`: the CI workflow's `name:`. Leave it out when the Project has no CI;
   - `caps` and `priorities`, as agreed.
   Write the guidance into `.factory/guidance.md`.
5. Run the secret setup that `init` printed, with the Owner, as someone allowed to change the repository's settings:
   - the commands create the GitHub Environment `factory`, limited to the default branch, and set `LINEAR_API_KEY` and `FACTORY_GITHUB_TOKEN` in it. Never put either in repository secrets;
   - `CLAUDE_CODE_OAUTH_TOKEN` goes in the repository secrets. It is the only secret an agent job reads;
   - `FACTORY_GITHUB_TOKEN` is a GitHub App token or a fine-grained token, not the workflow's own `GITHUB_TOKEN`, whose pushes trigger no workflow. Scope it to the Project with contents, pull requests and issues write access and actions read access, plus contents read access to `mohasarc/factory`. Never give it Workflows write access: then GitHub refuses any push that changes `.github/workflows/`.
6. Pin the Factory: `gh variable set FACTORY_REF --repo <owner/name> --body <Factory commit SHA>`. Every workflow refuses to run without it.
7. Copy `<factory>/templates/workflows/*.yml` into `<project>/.github/workflows/`, then:
   - in `factory-gate.yml`, replace `"CI"` under `workflow_run` with the CI workflow's `name:`, or, without CI, delete the `workflow_run` trigger;
   - in `factory-main-moved.yml`, replace `main` with the default branch when it has another name;
   - change nothing else. The Factory's tests pin the rest, and the secret rules depend on it.
   Commit the workflows and `.factory/` to the default branch. `schedule` and `workflow_run` only fire from workflows on the default branch.
8. Warn the Owner: any Project workflow that runs on pushes or PRs of `factory/*` branches runs code the Build agent wrote, with every secret that workflow reads. Go through those workflows with the Owner and drop secrets they do not need. The Factory's own workflows never run that code next to the Provider secrets.
9. Ask the Owner to turn off Linear's GitHub automation that moves Issues when PRs open, merge or close, for the Project's team. The Factory sets every Status itself.
10. Run `<factory>/instructions/install-gap-scan.md` with the Owner.
11. Report what you set up, what the Owner still has to do by hand, and the known limits the Owner accepted.
