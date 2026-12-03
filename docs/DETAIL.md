# PR Northstar

PR Northstar reviews pull requests on GitHub and GitCode against two things: the change itself and the repository's current trajectory.

## What it adds

- A **code pass** for correctness, security, data integrity, API compatibility, performance, tests, and concrete maintainability costs.
- A **repository-direction pass** that reads the README, roadmap/ADR-like documents, releases, recent merged and reverted pull requests, open issues, and recent commits.
- **Deterministic evidence verification.** A code finding must quote an added diff line; a direction claim must quote a named repository source. Unsupported claims are removed, not softened.
- **One sticky comment per pull request**, updated in place on later commits, backed by a small inspectable state file.
- **Feature toggles** for code, direction, memory, security, tests, and coverage.
- **Safe defaults**: automatic review is opt-in, comments are dry-run by default, drafts and labeled PRs are skipped, and there is no approve or merge action.

## Setup

1. Install the bundle from this directory (DSH **Plugins** → **Add plugin**).
2. Put a GitHub or GitCode token in the environment variable named by `tokenEnv`, or point `tokenFile` at a protected file.
3. Configure repositories and enable automatic review for the ones you want.
4. Leave `autoReview.dryRun: true` until the review quality is acceptable; set it to `false` to publish automatically.

The first automatic scan records existing pull requests as a baseline and does not comment on them. Only PRs that change after installation are reviewed unless `reviewExistingOnStart` is enabled.

## Manual review

Use the `pr_northstar_review` tool with a configured repository and PR number. It is a dry run by default; set `post: true` to publish or update the sticky comment. Use `pr_northstar_status` to inspect budget, last scan errors, in-flight reviews, and the cached trajectory brief.

## Limits

- Reviews are model-generated and evidence-checked, not proof of correctness.
- v0.1 publishes one summary comment, not inline threads or suggestion blocks.
- Auto-review is poll-based, not webhook-driven, so latency follows `intervalSeconds`.
- The direction pass returns `insufficient_context` when the repository has not written down a direction it can quote.
- GitCode live write behavior was not exercised in the first release; see the repository README for details.

See the live demo in [PR #1](https://github.com/LeeonDaa/dsh-pr-northstar/pull/1). Read the full [README](../README.md) for configuration and the [architecture document](ARCHITECTURE.md) for the trust model.
