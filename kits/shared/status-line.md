# Status Line

A Status Line is one comment line that marks a Step run. Nothing reads it.

- Write one only when your prompt says `Status Lines: on`. When it says `off`, write none.
- Write at most one per Step run per Issue, on an Issue the run acted on, or on its PR where your Kit says so. A run that changes nothing writes none.
- Use this format: `Thin Factory · <Step> <what happened> · run <run id>`. Leave out `· run <run id>` when your prompt names no run.

Examples:

```text
Thin Factory · Build started · run 1234
Thin Factory · Gate passed · run 1240
Thin Factory · Triage: moved to Todo · run 1201
```

The Thin Factory itself writes one line you never write: after an Owner Decision or Gate run, when `max_fix_builds_per_day` holds the PR's Issue in Needs Fix, it writes on that PR:

```text
Thin Factory · Fix Build waiting: max_fix_builds_per_day reached (10/10), resumes after 00:00 UTC
```

A Status Line never carries anything the Owner or a later run needs. That belongs in a Report (`kits/shared/reports.md`).
