# Agents hold Provider credentials

Agent steps run in one job and act on Linear and GitHub directly, holding a Linear key per Project and a fine-grained GitHub token scoped to the Project repo with no workflow or admin rights. We accept that a poisoned Issue can make an agent vandalise Issues or push junk branches; it cannot merge past branch protection, deploy, or change workflows. Lean and flexible now; add isolation when a real incident or a multi-Owner setup justifies it.

## Considered Options

- **Agent jobs hold no Provider secrets** (mvp-v0's ADR 0003): start/agent/finish jobs with artifact handoffs, the agent returning JSON that code validated and wrote. Dropped: it drove most of the code and workflow size, and forced judgement into code.
