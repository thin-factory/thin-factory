# Ready bar

A Ready Issue is specified and prioritised enough to build without asking anyone. This is a skeleton until the Ready bar is defined. `.thin-factory/project.md` may add requirements, and they apply too.

A Ready Issue carries:

- **type**: one `type:<t>` label (`bug`, `feature`, `design`, `seo`, `content` or `chore`).
- **objective**: one sentence saying what the Project does differently when it is done.
- **benefit**: why it matters, against the priorities in `.thin-factory/project.md`.
- **acceptance criteria**: checkable statements. The Gate checks the PR against them, so each one must be something a reviewer can confirm from the PR and its evidence.
- **priority and order**: a priority, and a place among the other Issues.
- **source**: one `source:<s>` label (`owner`, `self-improvement`, `discovery` or `other`).

An Issue never becomes Ready while it is Held (`owner-held`) or carries `needs-owner`. An Issue the Owner moved to Todo by hand counts as a Ready Issue, whatever this bar says.
