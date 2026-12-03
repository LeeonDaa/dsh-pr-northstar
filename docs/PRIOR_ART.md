# Prior art and design lineage

PR Northstar borrows operating discipline from existing review systems and deliberately avoids their main blind spot: none of them read the repository's stated direction and history as review evidence.

## What was reviewed

| Practice | What it gets right | What PR Northstar borrows | What it does differently |
|---|---|---|---|
| [Qodo PR-Agent](https://github.com/the-pr-agent/pr-agent) | Budgeted findings, `min_finding_confidence`, one persistent summary comment, persistent finding state across pushes. | Finding caps, confidence gating, a single updatable comment, previous findings passed back to the model. | Adds a repository-direction pass; findings must quote the diff; direction claims must quote a repository source. |
| [CodeRabbit](https://docs.coderabbit.ai/overview/architecture) | Incremental review, severity/category taxonomy, file and label filters, learnings, PR triage. | Incremental head tracking, category/severity vocabulary, skip labels and drafts, one sticky comment. | Memory is a small inspectable repository brief plus finding fingerprints, not a vendor-side preference database. Direction claims are explicit and cited. |
| [GitHub Copilot code review](https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/code-review) | Repository instructions, full-project context, review-effort tiers. | Treating repository documents as context; configurable review depth and model. | Reads roadmap, releases, and revert history as intent, and grades direction claims against quoted sources. |
| [Graphite Diamond](https://graphite.com/docs/ai-reviews) | Problem / why it matters / concrete fix structure; generated-code exclusions; acceptance metrics. | Finding structure, generated-file/path ignores, low-noise posture. | Adds beyond-diff evidence and a repository trajectory assessment; no size-only cap. |
| [Greptile](https://www.greptile.com/docs/how-greptile-works/graph-based-codebase-context) | Code-graph context, confidence, nitpick suppression, review tiers. | Confidence as a gate; suppression rather than noisy downgrades. | Repository direction and maintainer cost are first-class; code-graph retrieval is outside v0.1. |
| [reviewdog](https://github.com/reviewdog/reviewdog) | Deterministic diff filtering and anchored findings; honest reporter capability matrix. | Only review added lines; state what coverage means. | v0.1 publishes a summary comment, not inline annotations; the evidence verifier is deterministic and testable. |
| [Danger JS](https://github.com/danger/danger-js) | Codified community norms, editable bot comments. | Repository policy expressed as review rules; one editable comment. | Norms are evidence for a model, not an arbitrary JavaScript file the bot executes. |
| [curl contribution policy](https://github.com/curl/curl/blob/master/docs/CONTRIBUTE.md) | Explicit AI-disclosure and contribution norms. | Direction pass can read contribution and AI policies as evidence. | The bot never approves or merges; it only asks and cites. |

## Trust lessons

The 2026 "Comment and Control" research on CI-wired review agents showed that pull request titles, bodies, and comments are attacker-controlled instructions when a bot has network and credential access. PR Northstar therefore:

- never executes the pull request or checks it out;
- never gives the review pass tools, shell, or arbitrary network access;
- wraps all pull-request and repository content as untrusted data;
- reads repository policy from the default branch, not from the PR head;
- keeps tokens out of prompts, state, errors, and outbound comments;
- has no approve, request-changes, merge, or label action.

References: [arXiv 2605.11229](https://arxiv.org/abs/2605.11229), [SecurityWeek summary](https://www.securityweek.com/claude-code-gemini-cli-github-copilot-agents-vulnerable-to-prompt-injection-via-comments/).

## The gap this project targets

Existing tools answer: "Is there a defect in this diff?" or "Does this match the codebase graph?" The maintainer question that remains unanswered is:

> Does this change belong in this project, at this point in its life, and what will it cost us if we accept it?

That question needs a different input: written direction, recent releases, prior attempts and reverts, open issues, documented policy, and the project's own contribution norms. PR Northstar makes that input first-class, requires evidence for every claim about it, and leaves the decision to a human.
