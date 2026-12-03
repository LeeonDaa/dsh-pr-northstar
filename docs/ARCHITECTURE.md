# Architecture

PR Northstar is a Host-only DSH bundle. It has no runtime npm dependencies and talks to DSH through two services: `ctx.llm` for model calls and `ctx.tools` for model-facing tools. GitHub and GitCode are reached with Node's built-in `fetch`.

## Modules

| Module | Responsibility |
|---|---|
| `src/index.ts` | Cordis entry, logger, config validation, lifecycle wiring. |
| `src/config.ts` | One place for defaults and validation; repository policy tightening. |
| `src/credentials.ts` | Token resolution from an environment variable or protected file. |
| `src/providers/*` | Provider-neutral API and the GitHub/GitCode adapters. |
| `src/context.ts` | Diff budgeting, evidence-line lookup, bounded repository dossier. |
| `src/prompts.ts` | Two evidence-contract prompts and JSON schemas. |
| `src/engine.ts` | Model calls, JSON repair, deterministic verification, verdicts, rendering handoff. |
| `src/render.ts` | One sticky Markdown comment, localized headings, hidden marker. |
| `src/state.ts` | Atomic JSON memory: heads, comment anchors, budget, brief. |
| `src/northstar.ts` | Orchestration, publication, baseline scan, watcher, status. |
| `src/tools.ts` | `pr_northstar_review` and `pr_northstar_status`. |

## Lifecycle

`apply()` validates config synchronously, constructs `Northstar`, and registers one `ctx.effect` that starts tools and (when enabled) the watcher. Tools are registered inside nested effects. Teardown aborts the watcher, waits for its loop, and disposes registrations.

If the state store cannot be created, the plugin logs the error and disables automatic review. Manual dry runs remain available; manual posting is refused because there is no durable comment anchor.

## Review transaction

A review is one operation with a single in-flight entry per PR:

1. Resolve the configured repository and token.
2. Fetch the PR and repository metadata; load the repository policy from the default branch.
3. Reject an unchanged head unless forced or moving from a dry run to a live comment.
4. Build the fitted diff and repository dossier.
5. Run the enabled passes sequentially. Each pass has a per-call timeout and one JSON-repair retry.
6. Verify every finding and direction signal against the exact context that was sent.
7. Render one comment.
8. Publish or update the sticky comment (unless quiet or dry-run).
9. Persist the reviewed head, verdict, finding fingerprints, comment id, and updated brief.

State is written after publication. If publication succeeds but the state write fails, the next scan could repeat the review; the state store reports the failure and automatic review continues only because the previous state remains readable.

## Trust boundaries

- **Untrusted content:** PR title, body, diff, repository documents, releases, issues, commits, and related search results. Both prompts wrap these blocks in `<untrusted_content>` and instruct the model to treat them as data.
- **Trusted policy:** plugin config and `.github/pr-northstar.json` from the repository's default branch. A PR cannot edit the policy that reviews it.
- **Credentials:** never placed in prompts or state. Errors redact the token; outgoing comments are scanned for common token patterns and the exact configured token.
- **Publication:** the only write action is one issue/PR comment. There is no approval, merge, label, or file write.
- **Evidence:** a code quote must appear on an added line in the fitted diff; the published line number is computed from the hunk, not taken from the model. A direction quote must appear in a source collected for that review.

## Provider differences

GitHub uses Link-header pagination, `patch` on the files endpoint, issue comments, and review events are not used. GitCode uses v5 paths, `total_page` headers, `patch.diff`, flat comments grouped by discussion, approve-only reviews, and encoded namespace owners. Both adapters map into the same `PullProvider` interface; no provider-specific branch exists in the engine.

## Budgets

`buildDiffBundle` prioritizes test and source files, caps files and characters, and records every omission. Dossier collection caps README and document characters, and samples recent history. The auto-review watcher consumes a per-repository daily budget before each model call and checks a per-PR review limit. `review.timeoutSeconds` bounds each model call.

## Failure behavior

- Provider HTTP failures are retried only for retryable statuses with bounded backoff, then reported with request id where available.
- A single failed pass is reported in coverage; both passes failing aborts the review. A failed review never records a reviewed head, so the next scan retries it.
- Invalid repository policy fails the review loudly and records the error in status.
- A truncated or empty diff cannot produce a `no_concerns` verdict.

## Testing

Tests run against the built `lib/` with Node's test runner. Provider tests use an injected fetch. Engine tests use a fake model stream and fixtures. Runtime tests use a fake provider and a real temporary state store to exercise baseline, dedupe, budget, policy failure, and tool rendering. Real composition is verified by installing the bundle into a DSH profile and exercising the tool and watcher.
