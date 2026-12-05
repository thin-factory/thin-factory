![Thin Factory: Triage, Build, Gate and Owner on one assembly line](assets/banner-clean.webp)

# Thin Factory

A software factory that advances a Project with little human involvement: a thin layer that coordinates Harnesses and Providers, with the tracker, the git host, rules, Kits and loops each replaceable per Project. Installed into a Project, it runs the Project's Main Loop on a Backlog in Linear or GitHub Issues: Triage readies Issues, Build turns each Ready Issue into one PR, the Gate checks the PR, and the Owner decides. Each Step is an agent given a Kit of instructions and Provider docs. Code only routes events and guards what must never go wrong: caps, the pick, and the Gate's rounds. Steps run headless in Claude Code or Codex, from GitHub Actions or from the Owner's own machine.

## Install

Paste this into an agent in the Project:

```text
Install the Thin Factory in this project: add the thin-factory skill from mohasarc/thin-factory,
then run its Install.
```

The agent adds the skill in three steps:

1. Check out the Thin Factory as `skills/thin-factory/SKILL.md` says under "The Thin Factory checkout": the latest release, or the default branch's head while there is none.
2. Copy `skills/thin-factory/SKILL.md` from that checkout into the Project, as SKILL.md in a folder named thin-factory inside the skills folder of each Harness the Owners use, or in one shared folder the others link to.
3. Run the skill's Install, which follows `kits/install/install.md`.

Install interviews the Owner one question at a time, writes `.thin-factory/`, sets up the Tracker, Linear or GitHub Issues on an organization's GitHub Project, and the GitHub repository, files Issues for missing guardrails and ends with Doctor. Before it starts, have ready:

- `gh` logged in as an admin of the Project repository, who can also add deploy keys to `mohasarc/thin-factory`.
- The Project repository in an organization, a free one will do: the Thin Factory identities' fine-grained tokens can't reach a repository of a personal account.
- An owner of that organization at hand. The Thin Factory identities join it as members, each taking a seat, and the owner approves their fine-grained tokens, unless the organization doesn't require that approval.
- A public repository, or a paid plan for a private one: the Thin Factory's rules need rulesets.
- Node 24 or later, and pnpm.
- With Linear as the Tracker: a Linear user for the Thin Factory, which is not an Owner, with its API key exported as `LINEAR_API_KEY` in the shell the agent runs in.
- With GitHub Issues as the Tracker: a GitHub Project of the organization that owns the Project repository, and `gh` logged in with the `project` scope. The Builder's and the Reviewer's tokens reach it, with no secret of its own.
- Two GitHub users for the Thin Factory Builder and the Thin Factory Reviewer, different from each other and from every Owner. Install can finish without them, and the Main Loop stays idle until they exist.

Install stores these as Actions secrets of the Project repository, or tells the Owner how to:

| Secret | What it is |
| --- | --- |
| `THIN_FACTORY_CORE_DEPLOY_KEY` | a read-only deploy key on `mohasarc/thin-factory`, which Install creates |
| `LINEAR_API_KEY` | with Linear as the Tracker: the Thin Factory's Linear user's API key |
| `THIN_FACTORY_BUILDER_TOKEN` | the Builder's fine-grained token: contents and pull requests write, actions read |
| `THIN_FACTORY_REVIEWER_TOKEN` | the Reviewer's fine-grained token: commit statuses and pull requests write, contents and actions read |
| `CLAUDE_CODE_OAUTH_TOKEN` | for Steps on Claude Code: the token `claude setup-token` creates |
| `CODEX_API_KEY` | for Steps on Codex: an OpenAI API key |

GitHub never shows a stored secret. Doctor checks a secret's value only when the shell it runs in holds the value under the secret's own name.

Read `docs/known-limits.md` first. Install walks the Owner through the limits that apply.

## Use

In the Project, ask the agent to "run the thin factory doctor" to check the setup and repair what it can. Ask it to "upgrade the thin factory", optionally naming a version, to move the Project to the latest release or that version: it shows what changed, regenerates the Thin Factory workflow, proposes changes to the Overlays and `.thin-factory/project.md`, and ends with Doctor. The Main Loop runs on its own from the Thin Factory workflow. The skill also runs one Step by hand.

## Develop

`AGENTS.md` lists the commands and how work lands here. `GLOSSARY.md` holds the vocabulary, and `docs/adr/` the decisions.
