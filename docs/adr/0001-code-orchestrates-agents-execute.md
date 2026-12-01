# Code orchestrates the loop; agents execute steps

The Main Loop's control flow (pick a Ready Issue, Build, Gate, wait for the Owner Decision) is deterministic code run by GitHub Actions, which invokes a Harness headless once per step. We chose this over one master agent skill running the whole loop so the Factory works with any Harness: the only capability required is "run this prompt in this repo". Inside a step an agent may orchestrate itself (e.g. spawn subagents); across steps it may not.

## Considered Options

- **Master agent skill drives the loop**: simpler to write, but ties the loop to one Harness's subagent support and is hard to resume or audit.
