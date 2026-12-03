# PR Northstar

PR Northstar is a DeepSeek Harness plugin that reviews GitHub and GitCode pull requests against two things at once: the change itself, and the repository the change is trying to join.

It is not another diff linter. It builds a budgeted repository dossier (README, roadmap and ADR-like docs, releases, recent merged and reverted PRs, open issues, recent commits, a cached trajectory brief), asks two focused model passes, verifies every claim against the exact quoted evidence, and writes one persistent review comment per pull request. A failed verification removes the claim instead of publishing it.

## Concept

Every review answers two questions:

1. **Is the code safe to merge?** Correctness, security, data integrity, API compatibility, performance, tests, and concrete maintainability costs. A code finding must quote an added line from the diff.
2. **Does this belong here, now?** Direction fit, prior attempts and reverts, contract drift, documented policy, release discipline, maintenance cost, and the questions a maintainer should ask before merging. A direction claim must quote the repository context it relies on.

The second question is the difference. Existing bots have code graphs and lint inventories; very few read a roadmap, remember a revert, or notice that a PR quietly undoes a documented non-goal. PR Northstar treats that repository memory as a first-class input.

## Features

- **Two-pass, evidence-bound review.** A code pass and a repository-direction pass; unsupported findings and uncited direction signals are discarded deterministically.
- **One sticky comment.** A hidden marker lets the next review update the same comment. No per-push comment stream.
- **Delta-aware memory.** Reviewed head SHAs, prior findings, comment ids, and the trajectory brief live in a small inspectable JSON file.
- **Feature toggles.** Select code review, direction review, memory, security scope, test-adequacy scope, and coverage reporting independently.
- **Safe by default.** Auto-review is opt-in per repository, comments are dry-run by default, drafts and labeled PRs are skipped, and no approval or merge action exists.
- **Install-time baseline.** Existing open PRs are recorded, not commented on. Only work that changes after installation is reviewed unless `reviewExistingOnStart` is set.
- **Budgeted context.** File count, per-file patch size, total diff size, repository-context size, daily review count, and per-PR review count all have limits.
- **GitHub and GitCode.** One provider interface, two adapters with their real API differences (GitCode's GitLab-flavored v5 API, header pagination, approve-only reviews, namespace encoding).
- **Repository policy file.** `.github/pr-northstar.json` lets maintainers tighten review policy and opt paths or labels out; it is fetched from the default branch, so a PR cannot rewrite the policy that judges it.

## Live demo

[PR #1](https://github.com/LeeonDaa/dsh-pr-northstar/pull/1) is an intentionally flawed demonstration pull request. PR Northstar reviewed it automatically, posted one comment, and updated that same comment after a follow-up commit fixed one of the findings. The comment there is real output from this release, not a mock-up.

## Install

PR Northstar is a DSH bundle. From a local checkout:

```sh
pnpm install
pnpm build
```

Then in DSH, open **Plugins** → **Add plugin** and choose this directory, or install it through the Plugin Manager with the absolute package directory. The bundle patch inserts a `pr-northstar` row with auto-review disabled and no repositories, so installation alone posts nothing.

The plugin has no runtime npm dependencies. It uses the model service and tool registry already present in the DSH profile, so `@deepseek-ai/cordis`, `@deepseek-ai/dsh-llm`, and `@deepseek-ai/dsh-tools` stay owned by the harness.

## Configure

Edit the plugin row config (or the bundle patch in a checkout):

```yaml
- insert:
    - id: pr-northstar
      name: dsh-pr-northstar
      config:
        model:
          provider: deepseek-official
          model: deepseek-flash
        language: auto
        features:
          code: true
          direction: true
          memory: true
          security: true
          tests: true
          coverage: true
        review:
          maxFindings: 6
          minConfidence: 0.6
          minimumSeverity: minor
          maxFiles: 30
          maxDiffChars: 120000
          quietWhenClean: false
        autoReview:
          enabled: true
          intervalSeconds: 300
          reviewExistingOnStart: false
          comment: true
          dryRun: true
        repositories:
          - provider: github
            owner: LeeonDaa
            repo: dsh-pr-northstar
            tokenEnv: GITHUB_TOKEN
            autoReview:
              enabled: true
              comment: true
              dryRun: false
```

### Tokens

Set the environment variable named by `tokenEnv` (defaults: `GITHUB_TOKEN`, `GITCODE_TOKEN`) in the process that launches DSH, or point `tokenFile` at a file outside the repository:

```yaml
          - provider: gitcode
            owner: your-namespace
            repo: your-project
            tokenFile: ~/.config/dsh/gitcode.token
```

Use a token with permission to read the repository and write issue comments. For GitHub a classic token with `repo` (or `public_repo`) is enough. PR Northstar never writes tokens to its state file or logs; errors redact the configured token, and outgoing comments are scanned for token-like strings before publication.

### Manual use

Two tools are registered:

- `pr_northstar_review` — review a configured PR. Defaults to a dry run and posts nothing; `post: true` publishes or updates the sticky comment. `force: true` re-reviews an unchanged head.
- `pr_northstar_status` — show configured repositories, auto-review state, daily budget, last scan error, in-flight reviews, and the cached trajectory brief. No network call.

### Repository policy

Maintainers can add `.github/pr-northstar.json` on the default branch:

```json
{
  "language": "auto",
  "features": { "security": true },
  "maxFindings": 4,
  "minConfidence": 0.75,
  "minimumSeverity": "major",
  "ignorePaths": ["**/generated/**"],
  "skipLabels": ["dependencies"]
}
```

The file can only tighten settings: it may lower finding counts, raise the confidence or severity floor, disable a feature, add ignored paths, and add skip labels. It cannot add credentials, enable auto-review, turn off dry-run, or bypass the plugin configuration. Invalid policy fails the review loudly instead of silently falling back.

## Design lineage

PR Northstar borrows the useful parts of existing review systems: Qodo PR-Agent's budgeted persistent review, CodeRabbit's incremental and category-aware output, Graphite's problem/impact/fix structure, and reviewdog's insistence on only reviewing changed lines. It adds the repository-direction plane those tools leave out, and makes every claim about that plane cite its source.

See [docs/PRIOR_ART.md](docs/PRIOR_ART.md) for the comparison, including what was deliberately not copied and the prompt-injection lessons behind the trust model.

## How a review is built

```text
poll provider
   │
   ├─ baseline newly installed repositories (no comments)
   ├─ skip drafts, labels, bot authors, unchanged heads, budget-exhausted repos
   ▼
collect context (bounded requests)
   ├─ PR metadata + changed files + fitted diff
   ├─ repository dossier: README, docs, releases, merged/reverted PRs,
   │  open issues, commits, related search, previous trajectory brief
   └─ prior review: head, verdict, summary, finding fingerprints
   ▼
code pass ────────────────┐
direction pass ───────────┤  two model calls, strict JSON output
   ▼                       ▼
deterministic verification
   ├─ finding quote → added line in that file's patch (line computed from hunk)
   ├─ direction quote → exact match in a cited dossier source
   ├─ confidence / severity / severity-floor / duplicate / cap gates
   ▼
render one Markdown comment
   ▼
update the existing sticky comment, or create it
```

The code pass sees the diff, repository context, and prior review. The direction pass sees the repository dossier, the diff, file list, and prior review. Neither pass gets tool access, shell access, or the ability to write anything except the final comment body.

### What "evidence-bound" means

- A code finding without an exact quote on an added line is dropped and counted in `suppressed`.
- A direction signal without an exact quote in a named source is dropped; a `misaligned` verdict with no surviving signal is downgraded to `insufficient_context`.
- If the diff or repository context was truncated, a clean review returns `insufficient_context`, not `no_concerns`.
- The published comment always states how many changed files were reviewed, how many were omitted, and why.

## Safety and trust

- **No code execution.** The plugin never checks out or runs a pull request.
- **Untrusted input is labelled.** PR titles, bodies, diffs, and repository documents are wrapped as untrusted data in both prompts; policy files are read from the default branch, never from the PR head.
- **No silent approval.** There is no approve, request-changes, merge, or label action. The only write is a comment.
- **Comment dedupe is durable.** State persists the comment id and reviewed head, so a restart does not create a second sticky comment. If state cannot be persisted, automatic review is disabled rather than posting without a dedupe anchor.
- **Secrets stay out.** Tokens are read at review time, never stored in bundle config by this project, and redacted from errors and outbound comments.
- **Budgeted by design.** Daily and per-PR review limits plus context caps keep cost predictable.

## Configuration reference

| Field | Default | Meaning |
|---|---|---|
| `model.provider` / `model.model` | `deepseek-official` / `deepseek-flash` | DSH model route used by both passes. |
| `model.reasoningEffort` | unset | Optional route-supported effort. |
| `model.temperature` / `model.maxTokens` | `0.2` / `4096` | Sampling and output cap per pass. |
| `language` | `auto` | `auto`, `en`, or `zh`; auto detects CJK text in the PR. |
| `features.code` | `true` | Code-review pass. |
| `features.direction` | `true` | Repository-direction pass. |
| `features.memory` | `true` | Reuse and update the cached trajectory brief. |
| `features.security` | `true` | Allow security findings in the code pass. |
| `features.tests` | `true` | Allow test-adequacy findings. |
| `features.coverage` | `true` | Publish coverage and omission notes. |
| `review.maxFindings` | `6` | Hard cap after verification. |
| `review.minConfidence` | `0.6` | Findings below this confidence are dropped. |
| `review.minimumSeverity` | `minor` | `blocker`, `major`, `minor`, or `nit`. |
| `review.maxFiles` / `review.maxFilePatchChars` / `review.maxDiffChars` | `30` / `14000` / `120000` | Diff budget. |
| `review.maxDossierChars` | `60000` | Repository-context budget. |
| `review.timeoutSeconds` | `240` | Per model call. |
| `review.quietWhenClean` | `false` | When true, a clean review does not create a new comment; an existing sticky comment is still updated. |
| `autoReview.enabled` | `false` | Master switch for the watcher. |
| `autoReview.intervalSeconds` | `300` | Minimum 30. |
| `autoReview.reviewExistingOnStart` | `false` | If false, the first scan records a baseline without reviewing. |
| `autoReview.comment` | `true` | Publish the sticky comment when auto-reviewing. |
| `autoReview.dryRun` | `true` | Safety default; must be set to false to publish automatically. |
| `autoReview.perPrLimit` / `perDayLimit` | `6` / `20` | Priorities for review cost. |
| `autoReview.skipDrafts` | `true` | Skip draft PRs. |
| `autoReview.skipLabels` | `wip`, `dependencies`, `no-ai-review`, `skip-review` | Case-insensitive label skips. |
| `autoReview.requireLabels` | `[]` | If set, all labels must be present. |
| `repositories[].tokenEnv` | `GITHUB_TOKEN` / `GITCODE_TOKEN` | Token source environment variable. |
| `repositories[].tokenFile` | unset | Token file, read at review time. |
| `repositories[].baseUrl` | provider default | GitHub Enterprise or a GitCode-compatible host. |
| `repositories[].repoConfigPath` | `.github/pr-northstar.json` | Repository policy file. |
| `stateDir` | `$DSH_HOME/pr-northstar` | Durable state directory. |

## GitCode notes

GitCode is not a GitHub-compatible API. The adapter follows the v5 API:

- Base URL `https://api.gitcode.com/api/v5`, Bearer token.
- Pull requests are listed under `/repos/{owner}/{repo}/pulls`, with pagination in `total_page` headers.
- Namespaces containing `/` are encoded as one owner path segment.
- Diffs live in `pulls/{number}/files` under `patch.diff`; there is no PR-level `.diff`.
- Comments are flat notes under `pulls/{number}/comments`; the adapter keeps a state-stored comment id for updates and uses the list endpoint for recovery.
- Reviews are approve-only and there is no request-changes event; PR Northstar never approves and expresses concerns in the comment only.
- The repository metadata endpoint requires a token even for public repositories.

The adapter is covered by unit tests against the documented response shapes. Its open-PR list, PR detail, file/diff, and comment-list paths were exercised live against a public GitCode repository. Live GitCode write behavior (comment create/update permissions and `position` semantics) is unverified until a GitCode token is available; GitHub automatic review and comment publication are verified end to end in [PR #1](https://github.com/LeeonDaa/dsh-pr-northstar/pull/1).

## Install-time behavior and limits

- Auto-review reviews the repository as it exists at scan time; there is no webhook. Latency is bounded by `intervalSeconds`.
- GitHub and GitCode API rate limits apply. The client retries 429/5xx responses with bounded backoff and reports the request id where the host supplies one.
- v0.1 publishes one summary comment, not inline review threads or suggestion blocks. Line numbers are included in the comment so a human can navigate; inline anchoring is on the roadmap.
- `quietWhenClean` is accepted but not yet used to suppress clean reviews. A clean review still updates the sticky comment so the record stays current.
- The direction pass can only reason about documents and history it can fetch within budget. If the repository has no written direction, it returns `insufficient_context` instead of inventing one.
- The bot cannot prove code is correct. It can only surface evidence-backed concerns; maintainers remain responsible for the merge decision.

## Development

```sh
pnpm install
pnpm typecheck
pnpm test        # builds lib/ and runs node:test
```

CI runs the typecheck, tests, and a build-diff check so the committed `lib/` stays current.

## License

MIT. See [LICENSE](LICENSE).
