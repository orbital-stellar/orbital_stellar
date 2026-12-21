# Audits

Published external security audit reports land here, one per report, named
`YYYY-MM-DD-<scope>.md` (or the auditor's original PDF/format alongside a
short `.md` index entry if the original isn't Markdown).

**Nothing is published here yet.** No external audit of Orbital has been
published. There is no custodial contract to audit, because the vault scope
was dropped in #1137 (see
[`../design/workers.md` §6](../design/workers.md#the-vault-pattern-was-cut)
and [`SECURITY.md`'s "No custodial contract"](../../SECURITY.md#no-custodial-contract-phase-4-worker-layer)
section). This directory will hold reports for whatever contracts ship. Today
those are `registry`, `demo-emitter` and `payroll`, all on testnet. The vault
audit was tracked in #1069, "22.2 Vault security audit and property tests",
which is now closed.

When a report is added here:

- It is published in full, including every finding - not a curated summary.
- Any finding that was accepted rather than fixed carries a written
  accepted-risk rationale in the same report.
- `SECURITY.md`'s audit-gate section is updated with a link to the report and
  its landing commit.
