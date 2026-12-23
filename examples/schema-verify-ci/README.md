# schema-verify-ci

A GitHub Actions template that checks your published schema against the deployed
contract on every release.

1. Copy `workflow/verify-schema.yml` to `.github/workflows/`.
2. Copy `scripts/verify.mjs` and your schema file.
3. Set `CONTRACT_ID`, `SCHEMA_PATH`, `NETWORK` and `RPC_URL` in the workflow.

`schema/example.json` is a copy of
`packages/abi-registry/specs/community/CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2.json`,
so the template runs as is.

| Exit code | Verdict | Job |
| --- | --- | --- |
| 0 | `match` | passes |
| 1 | `mismatch` | fails |
| 2 | `unverifiable` (no embedded spec) | fails |
| 3 | `error` (usage, unreadable file, RPC) | fails |
