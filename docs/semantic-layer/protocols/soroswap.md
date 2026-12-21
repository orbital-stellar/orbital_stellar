# Soroswap Events in Plain Terms

A single Soroswap trade lights up several contracts at once: the **router**, one or more **pair** pools, and the **token** contracts being moved. This guide walks through what each contract emits and how to read them without double-counting.

## Verified Mainnet Contracts

| Role | Contract ID | Verified Spec |
|---|---|---|
| Router | `CAG5LRYQ5JVEUI5TEID72EYOVX44TTUJT5BQR2J6J77FH65PCCFAJDDH` | [`specs/community/CAG5LRYQ….json`](../../../packages/abi-registry/specs/community/CAG5LRYQ5JVEUI5TEID72EYOVX44TTUJT5BQR2J6J77FH65PCCFAJDDH.json) |
| Pair (example pool) | `CAM7DY53G63XA4AJRS24Z6VFYAFSSF76C3RZ45BE5YU3FQS5255OOABP` | [`specs/community/CAM7DY53….json`](../../../packages/abi-registry/specs/community/CAM7DY53G63XA4AJRS24Z6VFYAFSSF76C3RZ45BE5YU3FQS5255OOABP.json) |
| Factory | `CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2` | [`specs/community/CA4HEQTL….json`](../../../packages/abi-registry/specs/community/CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2.json) |

---

## Walkthrough of One Real Trade

Transaction: [`21e3ee4305ffd43a44b93425cd9d47260c6d7c1efe6da1a9df5c5db2b2eff31f`](https://stellar.expert/explorer/public/tx/21e3ee4305ffd43a44b93425cd9d47260c6d7c1efe6da1a9df5c5db2b2eff31f)

In a Soroswap router trade, events fire in this order:

| Order | Contract | Event Topics | Plain Meaning |
|---|---|---|---|
| 1 | Input Token (SEP-41 / SAC) | `["transfer", from, pair]` | The trader sends the input token into the first pair pool. |
| 2 | Output Token (SEP-41 / SAC) | `["transfer", pair, to]` | The pair pool sends the output token to the recipient (or the next pool on a multi-hop path). |
| 3 | Soroswap Pair | `["SoroswapPair", "sync"]` | The pair records its updated token reserves (`new_reserve_0`, `new_reserve_1`) after the swap. |
| 4 | Soroswap Pair | `["SoroswapPair", "swap"]` | The pair logs the exact amounts in and out of that single pool (`amount_0_in`, `amount_0_out`, `amount_1_in`, `amount_1_out`, `to`). |
| 5 | Soroswap Router | `["SoroswapRouter", "swap"]` | The router logs the user's end-to-end trade across the full `path`, with `amounts` for every hop and the final `to` address. |

*(On a multi-hop trade, steps 2–4 repeat for each pair along the path before the router emits its single summary event at the end.)*

---

## Router Swap vs. Pair Swap: Why They Are Counted Differently

- **The router's `swap` is the person's whole trade.** If a trader swaps Token A → Token B → Token C in one transaction, the router emits **one** `["SoroswapRouter", "swap"]` event summarizing the entire journey (`path: [A, B, C]`, `amounts: [inA, midB, outC]`).
- **Each pair's `swap` is one pool's part of it.** That same two-hop trade emits **two** `["SoroswapPair", "swap"]` events — one from the A/B pool and one from the B/C pool.
- **Don't sum both together.** If you are measuring **user trade volume**, count router swaps (or direct pair swaps where no router was involved). If you are measuring **per-pool liquidity volume and fees**, count pair swaps.

## Why a Pair's `swap` Event Doesn't Say Which Token Went In

A Soroswap pair event carries four numeric fields: `amount_0_in`, `amount_0_out`, `amount_1_in`, and `amount_1_out` — with **no token addresses** in the event payload.

Each pair contract is permanently bound to two tokens sorted at creation time (`token_0` and `token_1`). To know which token went in and which came out:

1. Check which pair of fields is non-zero (`amount_0_in > 0` and `amount_1_out > 0` means `token_0` was sold for `token_1`; the reverse means `token_1` was sold for `token_0`).
2. Look up the pair's `token_0` and `token_1` addresses once (from the factory's `new_pair` event or the pair contract's `token_0()` / `token_1()` view methods) and cache them by pair contract ID.

---

## Liquidity & Pool Lifecycle Events

### Deposit (Add Liquidity)

- **Example tx:** [`2da612d400687a922146fda5038eddb6e3823904437f9337a35e8b4efcbdbfe7`](https://stellar.expert/explorer/public/tx/2da612d400687a922146fda5038eddb6e3823904437f9337a35e8b4efcbdbfe7)
- **What happens:** The user transfers both underlying tokens into the pair, the pair mints LP share tokens (`mint`), emits `["SoroswapPair", "sync"]` with the new reserves, and emits `["SoroswapPair", "deposit"]` (`to`, `amount_0`, `amount_1`, `liquidity`, `new_reserve_0`, `new_reserve_1`).

### Withdraw (Remove Liquidity)

- **Example tx:** [`aff99447204043f69bb0e9329be6c0b242cf2350c80123b718faf92435f887c4`](https://stellar.expert/explorer/public/tx/aff99447204043f69bb0e9329be6c0b242cf2350c80123b718faf92435f887c4)
- **What happens:** The user sends LP share tokens back to the pair, the pair burns them (`burn`), transfers both underlying tokens out to the recipient, emits `["SoroswapPair", "sync"]`, and emits `["SoroswapPair", "withdraw"]` (`to`, `amount_0`, `amount_1`, `liquidity`, `new_reserve_0`, `new_reserve_1`).

### New Pair (Pool Created)

- **Example tx:** [`3706e6bea89101afe7e4af88c77067231cd4cddc00cbedab251e02666925ab86`](https://stellar.expert/explorer/public/tx/3706e6bea89101afe7e4af88c77067231cd4cddc00cbedab251e02666925ab86)
- **What happens:** The factory deploys and initializes a new pair contract and emits `["SoroswapFactory", "new_pair"]` with `token_0`, `token_1`, `pair`, and `new_pairs_length`.

---

## Source Code References (`soroswap/core`)

| Event | Contract | Source |
|---|---|---|
| `["SoroswapRouter", "swap"]` | Router | [`contracts/router/src/event.rs`](https://github.com/soroswap/core/blob/main/contracts/router/src/event.rs) (`SwapEvent`) |
| `["SoroswapPair", "swap"]` | Pair | [`contracts/pair/src/event.rs`](https://github.com/soroswap/core/blob/main/contracts/pair/src/event.rs) (`SwapEvent`) |
| `["SoroswapPair", "sync"]` | Pair | [`contracts/pair/src/event.rs`](https://github.com/soroswap/core/blob/main/contracts/pair/src/event.rs) (`SyncEvent`) |
| `["SoroswapPair", "deposit"]` | Pair | [`contracts/pair/src/event.rs`](https://github.com/soroswap/core/blob/main/contracts/pair/src/event.rs) (`DepositEvent`) |
| `["SoroswapPair", "withdraw"]` | Pair | [`contracts/pair/src/event.rs`](https://github.com/soroswap/core/blob/main/contracts/pair/src/event.rs) (`WithdrawEvent`) |
| `["SoroswapFactory", "new_pair"]` | Factory | [`contracts/factory/src/event.rs`](https://github.com/soroswap/core/blob/main/contracts/factory/src/event.rs) (`NewPairEvent`) |
