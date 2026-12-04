# Reports

A Report is a purposeful comment, written for the Owner or the next agent. Post one only when it says something the reader needs. Reports are always posted, whatever the Status Lines setting.

## Format

The first line is the heading `**Thin Factory Report: <kind>**`. The body says what happened and why, in plain language. When the Owner must act, end with what they need to decide.

```text
**Thin Factory Report: Build failed**

The wall header has no count field in the current data model, and adding one
needs a migration the Issue doesn't mention.

What the Owner needs to decide: allow a migration for this Issue, or narrow
it to counting on the client.
```

## Kinds

- **Build failed**: why the Build stopped.
- **Too large**: why the Issue is too large, with a suggested split.
- **Gate failed**: the Gate's findings.
- **Gave up after N Gate rounds**: the Issue leaves the loop for the Owner.
- **Owner note**: the Owner's reimplement or revise request, for the next Build.
- **Triage suggestion**: a change Triage would make to a field the Owner set (`kits/shared/owner-fields.md`), or what an Issue still needs before it can be Ready.
- **Orphaned Build**: an Issue a Build run left behind when it ended without finishing: In Progress or Fixing, or In Review without the PR or push the Gate needs (`kits/build/pick.md`).

## Rules

- Post the Report on the Issue it concerns, through the Tracker Provider docs.
- A Report records why. Never rely on it for state: the Thin Factory reads counts and decisions from Provider state, never from comments.
