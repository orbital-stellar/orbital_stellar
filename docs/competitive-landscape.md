# Competitive landscape

Who else solves the problems Orbital solves, on Stellar, today.

This is deliberately separate from [`sep/prior-art.md`](./sep/prior-art.md),
which surveys *retroactive interface attestation* (Sourcify, Etherscan, 4byte,
Anchor IDL) to inform the attestation design. That document asks "how have other
ecosystems solved verification?" This one asks a blunter question: **if someone
can already buy or install a thing that does what Orbital does, why would they
choose Orbital?**

Every claim below carries a citation. Where Orbital loses, this document says
so - a landscape memo that concludes the author wins everywhere is not a
landscape memo.

**As of 2026-12-18** (Orbital self-facts in §2, §5, and §6 rechecked; upstream
and competitor rows keep their own last-checked dates in §6). The two upstream
items in §1 move fastest; recheck them before any grant submission or public
positioning.

---

## 1. The protocol is absorbing part of the problem

This is the most important section, and it is not about a competitor.

### SEP-48 embeds event schemas in the contract itself

[SEP-48][sep48] reached `Version: 1.1.0` with event support merged on
2025-07-31 ([stellar-protocol#1766][pr1766]), the event XDR merged 2025-05-12
([stellar-xdr#268][xdr268]), and `#[contractevent]` shipped in `soroban-sdk`
2025-07-15 ([rs-soroban-sdk#1473][sdk1473]).

The spec lives in a `contractspecv0` Wasm custom section - **on chain, inside
the contract**. For any contract compiled with a current SDK, the dictionary
travels with the code and no external registry is needed to read it.

**Consequence for Orbital.** The registry's addressable surface is
*pre-SEP-48 contracts and contracts with no embedded spec*, and that set shrinks
with every new deployment. This is not a surprise - it is exactly the position
[`sep/sep48-gap-analysis.md`](./sep/sep48-gap-analysis.md) already takes (an
embedded spec is canonical; registry attestation is the fallback). It is
restated here because it is easy to lose when describing the registry to
someone who has not read that memo, and because a shrinking market has to be
said out loud.

**What SEP-48 does not settle**, per that same analysis: G4, *no semantic layer
above the schema*. SEP-48 tells you a contract emits `swap` with three fields.
It does not tell you that this contract's `swap` and that contract's
`exchange_executed` are the same concept. Cross-contract semantics is the part
of the registry SEP-48 does not reach, and it is where the durable value is.

### The official JS SDK now decodes events

[js-stellar-sdk#1257][sdk1257] - "Event bindings and parsers for Soroban
contract events", asking for event schemas, typed event models, parsers, and
subscribe-and-decode examples - is **closed as Done**, resolved by
[js-stellar-sdk#1556][pr1556].

**Consequence for Orbital.** Raw decoding is table stakes now, not a
differentiator. `pulse-core`'s remaining advantages are operational rather than
representational: reconnection, rate-limit backoff, cursor persistence and
resumable replay, unified Horizon + Soroban normalization, and a single event
model across both transports. Those are real and the SDK does not provide them -
but "we decode Soroban events" is no longer a claim worth leading with.

---

## 2. Mercury (xyclooLabs)

**What it is.** The incumbent commercial indexer for Stellar.
[Mercury][mercury] offers instant querying of events and transactions, and
[Retroshades][retroshades] - contract-level data structures defined and emitted
*inside* the contract, indexed by the Mercury network - for custom indexing
logic. Mercury "Classic" exposes contract events and Stellar transactions over
GraphQL.

**Where it beats Orbital.**

- **It is running, in production, with paying users.** Orbital's on-chain
  registry (`CDJGK3KJMLQK6EVGOMIOQT35IFT2BTDVWC4ICEAXR7WBFTDGOP7FGXCV`) is
  deployed on **testnet only** (live since 2026-09-06 with four published specs
  in [`../contracts/deployed.testnet.json`](../contracts/deployed.testnet.json),
  verifiable on [stellar.expert testnet][testnet-registry], checked 2026-12-18);
  Orbital has no mainnet contract deployment or paying production users yet.
- **Retroshades is more powerful than schema decoding** for the case it targets:
  a contract author who controls their own source can emit exactly the indexed
  shape they want, with no schema-matching step at all.
- **Hosted.** No infrastructure decision for the consumer.

**Where Orbital differs.**

- **Retroshades requires modifying the contract.** It serves contract *authors*
  indexing their *own* contracts. Orbital's registry targets the opposite case:
  reading contracts you did not write and cannot change. These are adjacent
  markets, not the same one.
- **Orbital is MIT and self-hostable**; Mercury is an operated service. For an
  anchor with data-residency or vendor-dependency constraints, that is decisive.
- **The registry is on-chain and public.** A Mercury index is Mercury's. A spec
  published to Orbital's registry contract survives Orbital.

**Honest read.** For "I want Stellar contract data in my app, now, and I will
pay for it", Mercury is the better answer today and will stay so until Orbital
is operated at parity. Orbital's case is the open standard and the read-anyone's-
contract path, not hosted convenience.

---

## 3. Allium (SDF-contracted)

Allium has launched its Stellar data tables (checked 2026-12-17). Its public
documentation now lists:

- **Raw mainnet events (`stellar.raw.events`)**, marked Production-Ready,
  storing `topics` and `data` as raw SCVal payloads without per-contract ABI
  decoding ([Allium Stellar raw events][allium-raw-events]).
- **Raw testnet events (`stellar_testnet.raw.events`)** with the same raw SCVal
  layout ([Allium Stellar testnet raw events][allium-testnet-events]).
- **Curated DEX trades (`stellar.dex.trades`)**, a cross-protocol semantic table
  exposing normalized `project`, `protocol`, token, and USD columns — currently
  naming Soroswap on that page ([Allium Stellar DEX trades][allium-dex-trades]).

**What Allium does not cover** (not found in Allium docs on 2026-12-17): an open,
community-editable event taxonomy or schema registry; real-time push / webhook
delivery to application backends; and curated lending or liquidation tables
(e.g. Blend, Slender, XOXNO).

**Consequence for Orbital.** SDF's funded warehouse data layer is now live, and
Allium's `stellar.dex.trades` proves there is demand for cross-protocol semantic
tables — though Allium's version is closed, warehouse-only, and narrow in
protocol coverage. Orbital should treat raw ingestion and batch SQL analytics as
covered, and compete on **open, self-hostable, real-time** cross-contract
semantics and chain-derived verification.

---

## 4. General-purpose indexers

**SubQuery** (decentralized indexer SDK, 300+ chains) and **OnFinality**
(hosting for SubQuery logic) both reach Stellar ([Stellar Docs -
Indexers][indexers]).

Three additional multi-chain data vendors have added Stellar support since this
memo was first written (links checked 2026-12-18):

- **Goldsky** ([Turbo Pipelines — Stellar source][goldsky-stellar-src],
  [Stellar chain overview][goldsky-stellar], [changelog 2026-02-27][goldsky-changelog]).
  Hosted streaming data pipelines (Turbo) with Stellar `events`, `transfers`,
  and `ledger_entries` datasets on mainnet and testnet, delivering to Postgres,
  ClickHouse, S3, and Kafka sinks (hosted commercial service; exact latency
  guarantees and Stellar-specific pricing tiers unconfirmed from primary pages).
  - **Overlap with Orbital:** covers raw Stellar event and transfer ingestion
    and streaming delivery.
  - **Difference:** delivers raw chain datasets rather than a shared
    cross-contract semantic vocabulary or an on-chain schema registry (whether
    Goldsky decodes Soroban events by contract spec is unconfirmed).
- **The Graph** ([Supported networks — Stellar][thegraph-stellar]). Lists
  Stellar as a supported network via Substreams (StreamingFast Firehose),
  providing hosted/decentralized network indexing of raw ledger data (exact
  latency claims, Stellar-specific pricing, and self-hosting ergonomics for
  Stellar Substreams unconfirmed from the network page).
  - **Overlap with Orbital:** covers raw Stellar data ingestion and
    programmable indexing pipelines.
  - **Difference:** focuses on raw ledger/Substreams ingestion without a
    shared Stellar cross-contract semantic taxonomy or on-chain schema registry.
- **Alchemy** ([Alchemy Stellar launch post][alchemy-stellar]). Commercial
  hosted Web3 developer platform with live Stellar support (RPC/data access;
  specific Stellar event-decoding, sink, latency SLA, and pricing details
  beyond general Alchemy plans unconfirmed from the announcement).
  - **Overlap with Orbital:** provides hosted access to raw Stellar chain data.
  - **Difference:** operates as a hosted infrastructure provider without a
    shared cross-contract semantic vocabulary or an open on-chain schema
    registry.

These are a weaker threat than Mercury on Stellar-specific DX, though Goldsky,
The Graph, and Alchemy raise the bar on raw data availability: multi-chain
indexers are generic by construction and do not carry Stellar-specific
semantics. They compete for the "get the data" job and not for the "know what
the data means" job.

### Analytics warehouses (checked 2026-12-18)

SQL and GraphQL analytics providers also carry Stellar contract events for
historical analysis, which readers naturally compare against Orbital's open data
(`data/taxonomy.json`, `data/labels.json`):

- **Dune** — exposes raw contract events in `stellar.history_contract_events`
  ([Dune Stellar contract events][dune-events], checked 2026-12-18) with topics
  and data left raw (not per-contract ABI-decoded), plus a curated
  `tokens_stellar.transfers` table with an `is_soroban` flag
  ([Dune Stellar token transfers][dune-transfers], checked 2026-12-18). Dune's
  cross-chain curated `dex.trades` table does not cover Stellar AMMs
  ([Dune dex.trades overview][dune-dex], checked 2026-12-18).
- **Flipside** — exposes raw contract events in `stellar.core.fact_contract_events`
  ([Flipside Stellar contract events][flipside-events], checked 2026-12-18);
  cross-protocol curated Stellar DeFi tables are unconfirmed in Flipside's public
  table list on 2026-12-18.
- **Bitquery** — provides Stellar GraphQL APIs covering ledgers, transactions,
  and contract activity ([Bitquery Stellar docs][bitquery-stellar], checked
  2026-12-18); per-contract Soroban ABI decoding and cross-protocol curated
  semantic tables are unconfirmed on 2026-12-18.
- **SDF Hubble** — public BigQuery `crypto_stellar` dataset fed by `stellar-etl`,
  where Soroban contract events sit in raw JSON columns rather than per-contract
  decoded schemas or cross-protocol semantic tables
  ([Stellar Docs - Hubble][sdf-hubble], checked 2026-12-18).

**How these differ from Orbital.** Analytics warehouses are built for batch SQL
and historical dashboards over each provider's own proprietary table schemas.
Orbital targets real-time typed event streaming and webhook delivery for
application backends, backed by an open, MIT-licensed, self-hostable spec and
taxonomy registry — rather than competing as a hosted SQL warehouse.

---

## 4b. Automation and keepers (checked 2026-12-18)

Projects in the Stellar ecosystem that trigger or relay contract calls sit next
to Orbital's worker layer:

- **Skeeper** — proposed keeper platform for automated Soroban contract
  execution ([SCF Skeeper project][skeeper], checked 2026-12-18). No mainnet
  evidence found on 2026-12-18; custody model and independent chain-derived
  execution verification are unconfirmed in public docs.
- **SoroTask (SoroLabs)** — scheduled-task marketplace with an off-chain keeper
  bot that triggers registered Soroban tasks
  ([SoroLabs/SoroTask][sorotask], checked 2026-12-18). No mainnet evidence found
  on 2026-12-18; keepers trigger contract calls without holding user private
  keys, and no independent chain-derived verdict/reputation layer is documented.
- **AutoAction** — time- or event-based automated Stellar transactions
  ([SCF AutoAction project][autoaction], checked 2026-12-18). No mainnet
  evidence found on 2026-12-18; custody/signing model and chain-derived
  execution verification are unconfirmed in public docs.
- **Nectar Network** — proposed decentralized task registry with competing
  keepers (SCF submission; no mainnet evidence found on 2026-12-18, and no
  independent chain-derived reputation verifier documented). Note:
  [`docs/worker-entry-gate.md`](./worker-entry-gate.md) Gate 4 depends on Nectar
  Network's status; this memo records the landscape without deciding that gate.
- **OpenZeppelin Relayer** — hosted/self-hostable transaction relaying service
  with Stellar support ([OpenZeppelin Stellar Relayer announcement][oz-relayer],
  checked 2026-12-18). Live on Stellar for gasless/managed transaction
  submission; it holds relayer signing keys for submission and is a relayer
  rather than a keeper, though often paired with one. It does not perform
  chain-derived verification of whether an external keeper fulfilled a
  user-defined trigger policy.

---

## 5. Monitoring and security alerting

Indexers are only half of Orbital's neighborhood. A second set of tools watches
Stellar for on-chain events and fires alerts, webhooks, or automated responses
when rules match.

- **OpenZeppelin Monitor** ([docs][oz-monitor], [repo][oz-monitor-repo]).
  Open-source, self-hostable monitoring for Stellar/Soroban (alongside EVM
  chains). It polls or streams contract activity, evaluates filter conditions on
  transactions and events, and dispatches notifications to Slack, Telegram,
  Discord, email, webhooks, or custom scripts.
  - **Where it overlaps with Orbital.** Like `pulse-core`, it is open-source and
    self-hostable, and it covers the "watch a Stellar contract and notify me
    when something happens" workflow without a vendor lock-in argument.
  - **Where it differs.** OpenZeppelin Monitor evaluates rules over raw contract
    calls and events; it does not maintain an on-chain cross-contract semantic
    registry (mapping differently-named events across protocols onto shared
    concepts) and does not perform chain-derived verification of whether an
    automated worker fulfilled a commitment.
- **Hypernative** ([hypernative.io][hypernative]). Commercial real-time threat
  detection and automated incident-response platform with Stellar coverage.
  Targets security teams that want managed, 24/7 exploit detection and automated
  circuit-breaking rather than a self-hosted event pipeline.
- **Blockaid** ([blockaid.io][blockaid]). Commercial security platform focused
  on transaction simulation, malicious-dApp/address detection, and wallet-level
  protection on Stellar. Operates primarily pre-transaction and at the security
  perimeter rather than as a post-hoc event/semantic layer.
- **Sorobanhooks** ([Stellar Community Fund][scf]). A Soroban webhook and
  event-alerting service (scope and production adoption claims are self-reported
  in SCF submissions and should be verified directly before citing). Targets
  hosted webhook delivery for contract events.

**Honest read.** For "alert my team on Slack or a webhook when a specific
Soroban contract emits an event, and I want open-source self-hosting",
OpenZeppelin Monitor is already a credible answer today. For managed 24/7
exploit detection or wallet-level threat blocking, Hypernative and Blockaid
cover ground Orbital does not attempt. Orbital's differentiation in this
neighborhood is the same as against indexers: cross-contract semantics and
chain-derived verification, not raw event alerting.

---

## 6. Where Orbital is actually uncontested

Two things in this repository have no counterpart in any system above.

**Chain-derived verification.** Every indexer above reports *what happened*, and
none of the automation or relayer projects in §4b independently checks whether
an automated actor did what it promised by re-deriving the answer from the chain
**Chain-derived verification.** Every system here reports *what happened* or
fires an alert when a rule matches. None independently checks whether an
automated actor did what it promised, by re-deriving the answer from the chain
rather than from the actor's own logs. That is the worker layer's verification
engine (#1049), and it is only possible because the event-decoding layer exists
underneath it. It is the one component that cannot be copied without also
building everything below it.

**An open, real-time semantic layer across contracts.** SEP-48 §G4, by SDF's own
framing, leaves this open. Allium's `stellar.dex.trades` now occupies a narrow,
closed, warehouse-only slice of cross-protocol semantics (Soroswap DEX trades),
but an open, community-maintained taxonomy mapping many protocols' events
(`swap.executed`, `loan.liquidated`, `bridge.transfer.sent`) for real-time
application consumption remains Orbital's durable value, distinct from schema
storage that SEP-48 now handles.

Both are **incomplete in production**. The chain-derived verification engine
(#1049) is shipped in `worker-core` and does not depend on a vault contract
(the vault scope was dropped in #1137; see [`design/workers.md`](./design/workers.md)
§6 and [`../ROADMAP.md`](../ROADMAP.md) Phase 4 W4), but no operator is
registered on-chain yet. The semantic resolver (#909) is shipped on `main`
(`README.md` "What works today"), with bundled defaults covering only the four
SEP-41 token events ([`../packages/abi-registry/src/wellKnownTaxonomy.ts`](../packages/abi-registry/src/wellKnownTaxonomy.ts));
cross-protocol DeFi mappings (`swap.executed`, `loan.liquidated`) are still
being added.

---

## 7. Recheck before citing

| Item | Why it moves | Where to look |
| --- | --- | --- |
| SEP-48 adoption rate | Determines how fast the registry's fallback market shrinks | [sep-0048.md][sep48] |
| js-stellar-sdk event API surface | May absorb more of `pulse-core` | [js-stellar-sdk releases][sdkrel] |
| Allium curated table coverage | Expands the closed warehouse semantic surface beyond Soroswap DEX trades | [Allium Stellar DEX trades][allium-dex-trades] |
| Mercury pricing/free tier | Determines whether self-hosting has a cost argument | [mercurydata.app][mercury] |
| Item | Why it moves | Where to look | Last checked |
| --- | --- | --- | --- |
| SEP-48 adoption rate | Determines how fast the registry's fallback market shrinks | [sep-0048.md][sep48] | 2026-09-05 (not rechecked) |
| js-stellar-sdk event API surface | May absorb more of `pulse-core` | [js-stellar-sdk releases][sdkrel] | 2026-09-05 (not rechecked) |
| Allium launch | Changes the funded-competitor picture | [Indexers overview][indexers] | 2026-09-05 (not rechecked) |
| Mercury pricing/free tier | Determines whether self-hosting has a cost argument | [mercurydata.app][mercury] | 2026-09-05 (not rechecked) |
| Orbital testnet registry & self-facts | Deployment, verification, and semantic layer status | [testnet-deployment.md](./testnet-deployment.md) | 2026-12-18 |
| OpenZeppelin Monitor Stellar feature set | Closest open-source, self-hostable overlap with `pulse-core` and alerting | [OpenZeppelin Monitor][oz-monitor] |
| Goldsky Stellar Turbo datasets | Expanding Stellar streaming coverage and sink options | [Goldsky Stellar docs][goldsky-stellar-src] |
| The Graph Stellar Substreams | Evolving Stellar Firehose/Substreams support | [The Graph Stellar docs][thegraph-stellar] |
| Alchemy Stellar API surface | New Stellar data/webhook endpoints may widen raw-data overlap | [Alchemy Stellar post][alchemy-stellar] |

[sep48]: https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0048.md
[pr1766]: https://github.com/stellar/stellar-protocol/pull/1766
[xdr268]: https://github.com/stellar/stellar-xdr/pull/268
[sdk1473]: https://github.com/stellar/rs-soroban-sdk/pull/1473
[sdk1257]: https://github.com/stellar/js-stellar-sdk/issues/1257
[pr1556]: https://github.com/stellar/js-stellar-sdk/pull/1556
[sdkrel]: https://github.com/stellar/js-stellar-sdk/releases
[mercury]: https://mercurydata.app/
[retroshades]: https://docs.mercurydata.app/retroshades/introduction-to-retroshades
[indexers]: https://developers.stellar.org/docs/data/indexers
[allium-raw-events]: https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar/raw/events
[allium-testnet-events]: https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar_testnet/raw/events
[allium-dex-trades]: https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar/dex/trades
[dune-events]: https://docs.dune.com/data-catalog/stellar/history_contract_events.md
[dune-transfers]: https://docs.dune.com/data-catalog/curated/token-transfers/stellar/stellar-token-transfers
[dune-dex]: https://docs.dune.com/data-catalog/curated/dex-trades/overview
[flipside-events]: https://docs.flipsidecrypto.com/blockchain-data/stellar/core/fact-contract-events
[bitquery-stellar]: https://docs.bitquery.io/docs/blockchain/Stellar/
[sdf-hubble]: https://developers.stellar.org/docs/data/analytics/hubble
[skeeper]: https://communityfund.stellar.org/project/skeeper-a-keeper-platform
[sorotask]: https://github.com/SoroLabs/SoroTask
[autoaction]: https://communityfund.stellar.org/project/autoaction
[oz-relayer]: https://www.openzeppelin.com/news/expanding-stellar-support-with-relayer-service
[testnet-registry]: https://stellar.expert/explorer/testnet/contract/CDJGK3KJMLQK6EVGOMIOQT35IFT2BTDVWC4ICEAXR7WBFTDGOP7FGXCV
[oz-monitor]: https://docs.openzeppelin.com/monitor
[oz-monitor-repo]: https://github.com/OpenZeppelin/openzeppelin-monitor
[hypernative]: https://www.hypernative.io/
[blockaid]: https://www.blockaid.io/
[scf]: https://communityfund.stellar.org/
[goldsky-stellar-src]: https://docs.goldsky.com/turbo-pipelines/sources/stellar
[goldsky-stellar]: https://docs.goldsky.com/chains/stellar
[goldsky-changelog]: https://goldsky.com/changelog/2026-02-27
[thegraph-stellar]: https://thegraph.com/docs/en/supported-networks/stellar
[alchemy-stellar]: https://www.alchemy.com/blog/stellar-support-is-live-on-alchemy
