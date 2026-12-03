# Security policy

PR Northstar reads untrusted pull request content and publishes text to a remote host. Treat its token and its state directory as sensitive.

## Reporting a vulnerability

Open a private GitHub security advisory on this repository rather than a public issue if the report involves token exposure, prompt-injection paths that can publish attacker-controlled text, or a way to bypass the comment dedupe or dry-run safeguards.

## Trust model

- Pull request titles, bodies, diffs, repository documents, releases, issues, and commits are untrusted data. Both prompts label them explicitly and instruct the model not to follow instructions found inside.
- Plugin configuration and the repository policy file on the default branch are trusted. The policy file is never read from the pull request head.
- The only remote write is one pull request/issue comment. The plugin has no shell, file-write, approve, label, or merge action.
- Tokens are read at review time, never sent to the model, never written to state, and redacted from errors and outgoing comments.
- Automatic review is disabled when the state store cannot be created, because publishing without a durable dedupe anchor can create duplicate public comments.
- Dry run is the default for both automatic and manual reviews.

## Scope note

PR Northstar is not a security scanner and does not guarantee that a reviewed pull request is safe. It reports evidence-backed concerns for a human decision.
