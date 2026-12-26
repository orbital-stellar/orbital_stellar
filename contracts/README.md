# Orbital contracts

Soroban smart contracts backing Orbital's semantic layer. This is a standalone
Cargo workspace - it is **not** part of the pnpm workspace (`pnpm-workspace.yaml`
only globs `packages/*` and `apps/*`); it has its own toolchain and CI job.

## Contracts

- **`registry`** (`orbital-abi-registry`) - the on-chain ABI registry.
  `publish(publisher, contract_id, version, spec_hash, pointer)` records an
  immutable `(contract_id, publisher, version) -> SpecRecord` mapping, requires
  the publisher's authorization, and emits a `SpecPublished` event. Stores a
  hash + off-chain pointer, not the spec blob itself - integrity is verified by
  the caller re-hashing whatever it fetches from `pointer` and comparing it to
  `spec_hash`.
- **`demo-emitter`** (`orbital-demo-emitter`) - a tiny no-args `ping()` contract
  that emits a `Ping` event. Exists solely so the public `/demo/contracts` page
  can offer a "Fire test event" button without ever touching the registry
  contract's real publish path.
- **`payroll`** (`orbital-payroll`) - the reference contract for the worker
  layer's first rule, **the trigger is not the custodian**
  ([`docs/design/workers.md`](../docs/design/workers.md)). `configure()`,
  `fund()`, `disburse()`, `withdraw()`. `disburse()` takes **no caller
  authorization**: it checks that the window has elapsed, the balance covers
  the recipient set, and recipients are configured, and does not care who
  called it. `withdraw()` takes no destination parameter, so no call path sends
  funds anywhere but the configured owner. Emits `Disbursed` carrying the
  window index as a topic, so a verifier can answer "did window 7 fire?" from
  the chain alone.

  The event schema is declared with `#[contractevent]`, following `registry`,
  so it travels in the contract's own WASM spec and resolves through the same
  introspection path (`discoverContract` -> `parseContractSpec`) rather than
  needing a hand-maintained copy. A bundled well-known entry, which needs the
  deployed contract id, is added alongside the deployment.
- **`rent/tank`** (`orbital-rent-tank`) - prepaid rent for other people's
  contracts. A tank holds XLM for one target. Anyone may call `renew()`: it
  extends the target's ledger entries and repays the caller from the tank in the
  same transaction, so no key can spend a tank and no particular keeper has to
  stay online.

  | Way to pay | Call | Refundable |
  | --- | --- | --- |
  | Fixed fee for N renewals | `prepay` | Whatever is unspent |
  | Contribution of any size, by anyone | `fund` | The funder's share of what is unspent |
  | Toll on each call, set by the tank's owner | `charge`, or `rent/toll-gate` | No |
  | Payment towards rent, such as a sponsor's card | `pay` | No |
  | The owner's savings, shared by all their tanks | `save` and `set_autopay` | `withdraw` at any time |

  Tolls and payments are spent first, then contributions, then savings, and
  every `Renewed` event records how much came from each. The owner chooses how
  long a renewal lasts, from 1 to 180 days, and can change it while no funder has
  money in the tank.

  The repayment is an auction: it starts at a fifth of the tank's maximum when
  the target becomes due and climbs to the maximum, because a contract cannot see
  what a renewal really cost. A tank also pins the code it was funded for. If the
  target is upgraded, directly or through a CAP-85 shared reference, renewals
  stop until funders holding more than half the shares approve the new code, or
  the owner does when nobody else has money in the tank.

  `rent/` is its own workspace on a newer SDK. Build it with
  `stellar contract build` (stellar-cli 30 or newer) from `contracts/rent`.

  **Price a tank from a simulation, never a guess.** Nearly all rent is for the
  code, not the instance: about 9 to 18 XLM per 30 days for the two mainnet
  contracts measured on 2026-12-24 (34 and 51 KB). A `max_reward` below the real
  cost means nobody can afford to renew the target.
  Testnet ids and transactions are in `rent/testnet.json`.

  Known limits: a tank cannot read the target's real expiry, so whoever opens it
  must pass the right `live_until`; a renewal needs somebody to send it, such as
  `apps/web/scripts/rent-keeper.mjs`; only the instance and code are extended,
  not the target's own data entries; and it has not been audited.
- **`rent/extender`** (`orbital-rent-extender`) - extends any contract at any
  time and publishes an `Extended` event naming the target and the payer, so
  anyone can see the extension was made through Orbital. The network's own
  operation leaves no such trace and refuses memos. It holds no money, has no
  owner and never calls the target. `count()` is the number of successful
  calls, including any that added no time because the target already lived
  longer. Like every contract it needs rent itself, and can extend itself. See
  [how to verify an extension](#verify-an-extension-yourself).
- **`rent/toll-gate`** (`orbital-toll-gate`) - collects a tank's toll without
  changing the target: it charges the caller, then makes the call, in one
  transaction. Calls made directly to the target stay free. It holds nothing and
  must stay separate from the tank, because it calls whatever it is told to.
- **`rent/metered-demo`** (`orbital-metered-demo`) - a counter that charges each
  caller its tank's toll.
- **`vault`** (`orbital-vault`) - **placeholder only, not a working contract.**
  Empty crate (`src/lib.rs` is a doc comment, no `#[contract]`) that exists so
  `tests/property.rs` and `tests/fuzz.rs` - `#[ignore]`d specifications of the
  invariants the real vault must uphold (issue #1069) - compile and are
  visible to `cargo test`. The actual vault contract is issue #1068 ("22.1
  Soroban vault contract with hard constraints"), open and unstarted; it
  replaces this crate entirely. See [`SECURITY.md`'s no-custodial-contract
  policy](../SECURITY.md#no-custodial-contract-phase-4-worker-layer) for the
  mainnet-deployment policy.

## Verify an extension yourself

Nothing here uses Orbital's site or takes its word. You need
[stellar-cli 30.1.0](https://github.com/stellar/stellar-cli/releases/tag/v30.1.0)
and the hash of a transaction, which is on every receipt. Orbital's extender on
testnet is `CCRZGKZPQEIW56MRMWHHXOA2GPPFBUSCSBM5HM4MDPGFZQHY6HQF4OCU`.

**1. Did it go through Orbital, and who paid?**

```bash
stellar tx fetch events --network testnet --output json-formatted --hash <transaction hash>
```

Look for an `extended` event whose `contract_id` is the extender. Only that
contract can publish under its own ID. The two addresses are the contract that
was extended and the account that paid. The payer is whoever signed: Orbital
makes the extension, and does not pay for it.

**2. Did it really add time?**

```bash
stellar tx fetch meta --network testnet --output json-formatted --hash <transaction hash> | grep live_until_ledger_seq
```

This is the network's record, not the contract's. Each extended entry appears
twice: the ledger it would have expired at, then the new one. 17,280 ledgers is
about a day. To see when a contract expires now, read `liveUntilLedgerSeq` in:

```bash
stellar ledger entry fetch contract-data --network testnet --output json-formatted --instance --contract <contract ID>
```

**3. Is the extender the code in this repository?**

```bash
./contracts/rent/verify-extender.sh
```

It builds the extender from source and compares it with what testnet runs. CI
does the same on every change to `contracts/` and once a week
(`verify-rent-extender` in `.github/workflows/contracts.yml`), and GitHub signs a
statement of the commit each build on `main` came from. To check that signature
without building anything, using the GitHub CLI:

```bash
stellar contract fetch --network testnet --id CCRZGKZPQEIW56MRMWHHXOA2GPPFBUSCSBM5HM4MDPGFZQHY6HQF4OCU --out-file extender.wasm
gh attestation verify extender.wasm --repo orbital-stellar/orbital_stellar
```

Public nodes keep transactions for about seven days. After that, use the
extender's Events list on
[stellar.expert](https://stellar.expert/explorer/testnet/contract/CCRZGKZPQEIW56MRMWHHXOA2GPPFBUSCSBM5HM4MDPGFZQHY6HQF4OCU).
An earlier copy,
[`CA2UEI…W3GYSO`](https://stellar.expert/explorer/testnet/contract/CA2UEIJ5D4S2DDFMEIS24LGEXZUGAQWP7GOZTREJRAGN6KNOBYW3GYSO),
made five extensions on 2026-12-25 and 26, before CI built the contract.

## Registry durability (entry TTL)

Soroban archives persistent storage entries once their TTL runs out. The
guarantee a publisher gets from `registry` is:

| | |
| --- | --- |
| TTL every write asks for | `max_entry_ttl`, currently **3,110,400 ledgers (~180 days)** |
| When the contract re-extends | Once an entry is within 30 days of expiring (`LIFETIME_THRESHOLD`) |
| What a read does | **Nothing** - reads never extend a TTL |
| Keeping an entry alive past 180 days | Call `touch`, e.g. via `packages/abi-registry/scripts/touch-registry.ts` |

`publish` bumps the spec entry and both index entries (`Latest`, `Versions`) to
the network maximum, so a spec published once and never republished is good for
about 180 days without anyone doing anything. Earlier versions of the contract
bumped by 30 days, which meant the canonical record of a contract's event shape
archived roughly a month after publication and the `RestoreFootprint` cost
landed on a downstream consumer.

`MAX_ENTRY_TTL` in `registry/src/lib.rs` must never exceed the network's own
`max_entry_ttl` - the host rejects an extension that asks for more. It is a
validator-votable setting, not a protocol constant, so re-read it before
raising the value:

```bash
curl -s -X POST https://soroban-testnet.stellar.org \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLedgerEntries",
       "params":{"keys":["AAAACAAAAAo="]}}'
# STATE_ARCHIVAL config setting; max_entry_ttl is the first u32 of the payload.
# Both testnet and pubnet read 3,110,400 as of 2026-08-31.
```

### Why reads do not extend

Every resolver in this repo reads the registry through `simulateTransaction`
with an unfunded throwaway source (see
`packages/abi-registry/src/OnChainAbiRegistryClient.ts`). Extending a TTL is a
state change, so a read that extended would stop being a free simulation and
become a signed, fee-paying transaction for every consumer of every spec. The
durability budget is spent on the write path and on the keeper instead.

### Keeper

`packages/abi-registry/scripts/touch-registry.ts` calls the contract's
permissionless `touch(contract_id, publisher, versions)` entrypoint, which
re-extends the index entries plus up to `MAX_PAGE_SIZE` (25) spec versions per
call and returns how many entries it extended. It errors with `NothingToTouch`
rather than succeeding silently when the pair has no live entries.

**Cadence: run it at least every 90 days per `(contract_id, publisher)` pair** -
half the ~180-day window, so a single missed run is not an outage. Running it
more often is cheap: the contract only pays rent once an entry is inside the
30-day threshold, and is a no-op before that. Wiring it to a scheduled runner is
follow-up work; today it is a manual/cron-invocable script.

Note that `touch` cannot revive an entry that has *already* archived - that
needs a `RestoreFootprint` operation first.
`OnChainAbiRegistryClient` surfaces that case as a `RegistryEntryArchivedError`
(carrying the RPC's quoted restore fee) rather than as a `null` "never
published" result.

## Toolchain

Pinned via `rust-toolchain.toml`: an **exact** compiler version (currently
`1.97.1`), `wasm32v1-none` target, minimal profile.

The version is exact rather than `stable` because `deployed.testnet.json`
records the sha256 of the built WASM and CI re-derives it. A compiler upgrade
changes codegen, which changes the hash, which fails provenance on a source
tree nobody touched - that is exactly what happened when Rust 1.98.0 landed on
2026-08-18 against a deployment built on 1.97.1. Raising the pin is a
deliberate act: bump the channel, redeploy, commit both together.

**Note:** soroban-sdk 27's build script rejects the `wasm32-unknown-unknown`
target on Rust 1.82+ (reference-types/multi-value are enabled by default there
and unsupported by the Soroban environment) - use `wasm32v1-none` instead,
which has been available since Rust 1.84.

You'll also want the [Stellar CLI](https://developers.stellar.org/docs/tools/cli/install-cli)
(`stellar --version`) for deploying and interacting with contracts. Developed
against `stellar-cli 25.2.0` / `soroban-sdk 27.0.0`.

## Build & test

```sh
cd contracts
cargo test          # native unit tests (both contracts)
./build-wasm.sh     # production WASM build (pinned toolchain, paths remapped)
```

Build the WASM through `build-wasm.sh`, not `cargo build` directly. Its hash is
recorded in `deployed.testnet.json` and re-derived by CI, and the script is
what makes that hash reproducible: it asserts the pinned toolchain and passes
`--remap-path-prefix` for the cargo registry and the working tree. Without the
remapping, soroban-sdk's panic locations embed the builder's absolute paths, so
the same source produces different bytes under `/home/runner` than under your
home directory.

WASM artifacts land in `target/wasm32v1-none/release/orbital_abi_registry.wasm`
and `target/wasm32v1-none/release/orbital_demo_emitter.wasm`.

CI (`.github/workflows/contracts.yml`) runs both on every push/PR that touches
`contracts/**`.

## Deploy

`deploy/deploy.sh <network>` is the deployer; `deploy_testnet.sh` and
`deploy_mainnet.sh` are one-line wrappers around it, so the network can never
be changed by an environment variable on a script whose name says otherwise.

### Testnet

```sh
stellar keys generate orbital-deployer --network testnet --fund   # one-time
./deploy/deploy_testnet.sh
```

Deploys the registry, demo-emitter and payroll contracts and writes
`deployed.testnet.json`.

### Mainnet

```sh
stellar keys add orbital-deployer     # one-time; fund it with real XLM
./deploy/deploy_mainnet.sh
```

Deploys the registry and payroll contracts and writes `deployed.mainnet.json`.
Read [`docs/mainnet-deployment.md`](../docs/mainnet-deployment.md) first: it
covers key custody, the pre-flight checklist, and how the registry client picks
up the mainnet registry afterwards.

**demo-emitter is deliberately excluded from mainnet.** It is a testnet fixture
that exists so the docs, starters and e2e tests have a contract that emits on
demand; publishing a toy to the public network spends real XLM for no user.
Pass `CONTRACTS="registry demoEmitter payroll"` if you disagree.

Two guard rails stand in front of an irreversible act:

- **Mainnet needs an explicit confirmation.** Interactively you type
  `deploy to mainnet`; in a script you set `CONFIRM_MAINNET=yes`. Without
  either, a non-interactive shell is refused outright.
- **An already-populated manifest blocks a redeploy.** Deploying again
  publishes *new* contracts at *new* ids - it does not upgrade or migrate the
  existing ones, and anything already pointing at the old ids keeps pointing at
  them. Set `ALLOW_REDEPLOY=yes` to override.

Other environment variables: `DEPLOYER_IDENTITY` (default `orbital-deployer`),
`CONTRACTS`, and `RPC_URL` + `NETWORK_PASSPHRASE` together for a private
endpoint.

This is a manual, one-time act - contracts are immutable once deployed, so
deployment is intentionally not part of any CI pipeline. See that script's header comment and the maintainer
plan's "manual/gated steps" section for the secret-provisioning steps that
follow (GitHub repo secrets for the nightly integration test, Vercel env vars
for the demo's "Fire test event" route).

## Deployment Provenance & Reproducible Builds

`contracts/deployed.testnet.json` serves as the trust anchor for the whole registry: consumers resolve specs through the contract ID it names. To prevent this file from drifting from the source in `contracts/registry`, CI enforces deployment provenance on every PR and push.

The procedure:
1. CI builds the contracts through `build-wasm.sh`, which is what makes the output byte-for-byte identical across environments. Two inputs would otherwise leak in and both have to be controlled: the compiler version (pinned exactly in `rust-toolchain.toml`, and asserted by the script) and absolute build paths (normalised with `--remap-path-prefix`). The deploy script uses the same wrapper, so what gets deployed is what CI rebuilds.
2. The `wasmHash` values recorded in each `deployed.<network>.json` are compared against the newly built WASM hashes. A mismatch fails the job with a diff of expected vs actual.
3. The deployed WASM bytecodes are fetched directly from that network and hashed to ensure they exactly match the local build.

The job iterates over every `deployed.*.json` manifest and every contract key
inside it, so adding a network or a contract to a deployment brings it under
provenance automatically rather than needing the workflow edited too. A
manifest still holding `<placeholder>` ids is skipped, not failed.

Changing contract source without redeploying turns the CI job red. If you intentionally modify a contract, you must rebuild, redeploy (which updates `deployed.testnet.json`), and commit both the source changes and the updated JSON file together.

The job is path-filtered to `contracts/**`, so for three weeks nothing ran it and a stale deployment stayed invisible on `main` - it surfaced only when an unrelated PR happened to add a file under `contracts/`. It now also runs weekly (and on `workflow_dispatch`), so drift is caught without waiting for someone to touch a contract.
