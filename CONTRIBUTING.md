# Contributing

## Development

```sh
pnpm install
pnpm typecheck
pnpm test
```

`pnpm test` compiles `src/` into `lib/` and runs the Node test suite against the built files. Commit the regenerated `lib/` with any source change; CI checks it is current.

## Design constraints

- Keep provider-specific behavior in `src/providers/`. The engine and renderer must stay hosting-neutral.
- Every public claim must have deterministic evidence. Do not add a review category that cannot be verified against the exact context sent to the model.
- Never send credentials to the model or write them to state.
- Publication decisions stay in `Northstar`; tools may not bypass budgets, dedupe, dry-run, or repository policy.
- Comments and documentation describe behavior that is implemented and tested. Mark unverified live behavior as unverified.
- New configuration is validated in `src/config.ts`, defaults live in one place, and policy files can only tighten settings.

## Tests

Add unit coverage for parsers, adapters, verification gates, state transitions, and rendering. Use the fake provider/model in `tests/helpers.mjs` for runtime tests; do not require a real token in CI. Tests that need a temporary state directory must clean it up.
