# pulse-core Changelog

## [Unreleased]

### Added
- **`GalexieHistoricalSource`** - a `HistoricalSource` that reads contract events from a Galexie ledger export (SEP-54 layout), so `replayContracts({ historicalSource })` can replay ledgers older than any RPC's retention. It answers `getEvents` exactly as Stellar RPC does: event IDs and order, cursors, the 10,000-ledger scan window, filters, and both `xdrFormat`s. Checked against mainnet RPC for every event in seven ledgers, with a real mainnet ledger and RPC's answer for it kept as a test fixture. Reads the public AWS Open Data mainnet export or any self-hosted one. Each scanned ledger is one download, so long sparse replays are expensive; see the class docs.
- `scValToXdrJson` / `escapeSep51` - render an `ScVal` in Stellar RPC's `xdrFormat: "json"` shape (the Rust `stellar-xdr` serde output).

### Changed
- `@stellar/stellar-sdk` is now `^16.4.1` across the workspace. 16.2.0 cannot decode mainnet ledgers from protocol 30 (`unknown StellarValueType member for value 3`).

### Fixed

- Watching enough contracts to need more than one RPC request (six or more `subscribeContract` filters) no longer fails with `Cannot read properties of undefined (reading 'localeCompare')`. Stellar RPC stopped sending `pagingToken`; events are now ordered by `id` when it is missing.
- Contract events no longer say `inSuccessfulContractCall: false` when the RPC did not report it. Stellar RPC removed the field in v30, so every live event was marked as failed, and `@orbital-stellar/worker-core` ignored them. The field is now left out instead, and is optional on `RawSorobanEvent`.
- **`contract.emitted` events from a live Soroban RPC now carry `topics` and `data`.** `EventEngine` let the subscriber request `xdrFormat: "json"`, which the RPC answers with `topicJson` / `valueJson`, so both fields were `undefined` and topic filters, taxonomy names and ABI decoding could not match. The engine now requests base64 XDR.
- Watchers from `subscribeContract({ filters })` now receive the `contract.emitted` / `contract.invoked` events that match their filters, plus `event.decode_failed` and lifecycle notifications, as id-based watchers do; before, they were registered but never sent a contract event. Their RPC-shaped filters are matched in the RPC's own terms against the raw event (`contractIds`, base64 XDR `topics` with `*` and `**`, and `type`, where `"contract"` is `contract.emitted` and `"system"` / `"diagnostic"` are `contract.invoked`). The subscription starts Soroban polling on a running engine, and polling stops only when the last contract subscription of either kind is removed. On an engine without `soroban` config, the first contract subscription logs one warning that contract events need `soroban.rpcUrl`.
- The npm package now includes `migrations/001_cursor_store.sql`, the table `PostgresCursorStore` needs. The README shows how to apply it from `node_modules/@orbital-stellar/pulse-core/migrations/`.
- The default `SEP41_TAXONOMY` now resolves: `contract.emitted` events from a contract whose ABI spec exposes the SEP-41 functions carry `semantic` (#909).
- **`EventEngine`** now propagates the engine's `network` to taxonomy `ResolvableEvent`, enabling `network`-scoped entries to match correctly.
- `orbital codegen` runs `@orbital-stellar/abi-registry`'s `orbital-codegen` with the same arguments and exit code, as the README describes. Before, the `orbital` CLI accepted any unknown command, `codegen` included, printed nothing and exited 0. An unknown command now prints the error and the help and exits 1 (#1568).

## [0.2.0] - 2026-09-23

### Breaking Changes
- **`CoreConfig.abiRegistry` now defaults to an active registry client instead of `undefined`.** Previously, omitting `abiRegistry` meant no ABI lookup ever happened and `contract.emitted` events were dispatched synchronously. Now, omitting it resolves `@orbital-stellar/abi-registry`'s bundled well-known specs (USDC, EURC, AQUA, the native XLM wrapper) by default - and, once Orbital's on-chain registry contract is deployed, that too. This means:
  - `decodedData` now populates automatically for those well-known contracts with zero configuration.
  - `contract.emitted` event delivery is now **always asynchronous** (a microtask hop through the registry lookup), even for contracts the registry doesn't recognize - previously, delivery was synchronous whenever no `abiRegistry` was configured.
  - Pass `abiRegistry: false` to opt out entirely and preserve the exact pre-upgrade behavior (`decodedData` always `undefined`, synchronous delivery).

### Fixed
- **`decodedData` now contains the actually-decoded event payload**, not the raw ABI spec. Previously, `EventEngine.route()` set `decodedData` to the looked-up spec (or its raw XDR `entries`) instead of calling `@orbital-stellar/abi-registry`'s `decodeContractEvent()` against it - meaning every existing consumer configuring `abiRegistry` was silently getting the wrong thing on `contract.emitted` events. This was a bug, not a documented behavior; fixing it does change the shape of `decodedData` for anyone relying on the old (incorrect) output.

### Added
- `orbital typegen <contractId>` CLI command - generates TypeScript interfaces + Zod schemas for a deployed Soroban contract, resolving its spec from the on-chain registry first and falling back to live WASM auto-discovery.

## [0.1.0] - 2026-05-28

### Breaking Changes
- **WatcherNotification API**: The `timestamp` field on `WatcherNotification` (`engine.reconnecting` and `engine.reconnected` events) has been renamed to `emittedAt` to distinguish it from the on-chain `created_at` timestamp used in other events like `payment.received`.

See the root [`CHANGELOG.md`](../../CHANGELOG.md) for the full `v0.1.0` release notes across all packages.
