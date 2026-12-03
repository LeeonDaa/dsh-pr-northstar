# Roadmap

This file is the project's own north star. It is checked by the same review process the plugin applies to other repositories.

## v0.1 — trajectory review, one sticky comment

- Two-pass review with deterministic evidence verification.
- GitHub and GitCode adapters.
- Automatic watcher with install-time baseline and budgets.
- Repository policy file.

## v0.2 — inline findings and review threads

- Anchor verified findings to GitHub review comments and GitCode positions.
- Include committable suggestions only when the replacement is mechanically safe.
- Resolve a previous inline finding when the new head fixes the quoted defect.
- Keep the sticky summary as the canonical record.

## v0.3 — maintainer memory and routing

- Learn review norms from merged/reverted PR discussions, stored per repository and auditable.
- Suggest reviewers from CODEOWNERS and recent authorship of the touched paths.
- Add a repository health digest for maintainers, built from the same dossier without commenting on every PR.

## Later

- Optional webhook mode for installations that can receive GitHub/GitCode callbacks.
- A small read-only panel showing repository briefs, budgets, and suppressed findings.
- Replay benchmarks on a repository's own merged history to measure precision, not just recall.
