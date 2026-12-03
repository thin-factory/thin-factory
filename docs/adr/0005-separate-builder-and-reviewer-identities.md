# Separate builder and reviewer identities

Build opens PRs as a builder identity; the Reviewability Check runs as a separate reviewer identity. Branch protection requires one approval from the Owner or the reviewer, and auto-merge does the rest. GitHub forbids authors approving their own PRs, so the Build agent cannot self-merge, and auto-merge without the Owner needs no Thin Factory code: the reviewer approves only when the Gate Overlay's policy allows (default: never).
