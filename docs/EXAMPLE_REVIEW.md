# Example review

This is an illustrative output shape, not a claim that these findings are correct for any real project. A real review produced by this release, including its automatic sticky update after a follow-up commit, is visible in [PR #1](https://github.com/LeeonDaa/dsh-pr-northstar/pull/1).

```markdown
<!-- pr-northstar:sticky -->
<!-- pr-northstar:review head=4f3a2c1... generated=2026-12-03T09:30:00.000Z -->

## PR Northstar review

**Verdict:** needs review · **Risk:** medium · **Head:** `4f3a2c1d9e8b`

### Summary

The PR adds a retry budget to the queue worker and documents the new cap. The implementation is small, but the guard is placed before the retry policy is configured, so the first falsy item never receives the budget.

### Findings (1)

#### major · correctness · `src/queue.ts:42`

> await retry(value, { maxAttempts: 3 })

**Problem:** The retry policy is applied after the early return, so the guard path runs without a retry budget.

**Impact:** A falsy first item exits before the policy is configured, leaving later items with the worker's default unlimited retry behavior.

**Suggestion:** Configure the retry budget before the guard, or move the guard after the retry setup.

### Where this fits

**Trajectory:** misaligned · **Maintenance cost:** medium

The diff adds in-process retries, while the roadmap defers this work to v3.

- The roadmap defers in-process retries to v3.
  > In-process retries are explicitly out of scope until v3.
  — `docs/ROADMAP.md`
- Infinite retries were previously reverted.
  > Revert "Add infinite retries"
  — `recent reverts`

### Questions for the author

1. Is this budget intended to apply per job or per queue?
2. Does the documentation change also need to update the rollout notes for v2?

### Coverage

Reviewed 6 of 7 changed files · 14,203 diff characters.

Skipped files:
- `pnpm-lock.yaml` — ignored by path policy
```

The hidden marker is what lets the next review update this same comment. The visible content states its coverage, so a partial review never reads like a complete one.
