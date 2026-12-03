# One Router, a route table, thin Entries

Which Step runs for which event is decided by a deterministic Router reading a schema-validated YAML route table (core default, replaceable in `.thin-factory/config.yml`), not by one CI workflow per Step. Each environment gets a thin Entry that converts its native events into a closed set of Thin Factory Events, so the Thin Factory runs on GitHub Actions, locally, or later on any server with the same Router and table. Routing is never prose: Overlays can make a running Step do nothing, never make one run. On GitHub, cron triggers are generated from `schedules` by Install and Upgrade, because GitHub needs them static in the workflow file.

## Considered Options

- **One workflow per Step** (mvp-v0): routing spread over CI-specific YAML, every new Step meant a new file in every Project, and moving off GitHub meant rewriting all of them.
- **Polling Entry** (wake every 15 min, Router decides what's due): fully config-driven, but ~2,900 runs a month, each billed as at least a minute.
