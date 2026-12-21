# Phoenix Events in Plain Terms

Unlike AMMs that pack a whole trade into a single struct or map event, a Phoenix XYK pool (such as `CBHCRSVX3ZZ7EGTSYMKPEFGZNWRVCSESQR3UABET4MIW52N4EVU6BIZX`) emits **one separate Soroban event per field**. A single swap therefore shows up on chain as a burst of **eight** events, each tagged with two plain strings: `["swap", "<field>"]`.

---

## 1. One Swap = Eight Events

Example transaction: [`101bc097349c8585419e1a7ae74ba3762f0e67e71768130ecb3e791a6f64d24c`](https://stellar.expert/explorer/public/tx/101bc097349c8585419e1a7ae74ba3762f0e67e71768130ecb3e791a6f64d24c)

| Event Topics (strings) | Plain Meaning |
|---|---|
| `["swap", "sender"]` | The account or router address that initiated the swap. |
| `["swap", "sell_token"]` | The contract address of the token being sold into the pool. |
| `["swap", "offer_amount"]` | The gross amount of `sell_token` the trader offered. |
| `["swap", "actual received amount"]` | The net amount of `sell_token` actually received by the pool (quoted verbatim as emitted, spaces included). |
| `["swap", "buy_token"]` | The contract address of the token being bought out of the pool. |
| `["swap", "return_amount"]` | The amount of `buy_token` sent back to the trader. |
| `["swap", "spread_amount"]` | The price-impact / constant-product spread calculated on the trade. |
| `["swap", "referral_fee_amount"]` | The fee portion routed to a referrer, if any (otherwise `0`). |

Source: [`Phoenix-Protocol-Group/phoenix-contracts` — `contracts/pool/src/contract.rs`](https://github.com/Phoenix-Protocol-Group/phoenix-contracts/blob/main/contracts/pool/src/contract.rs) (`do_swap`).

---

## 2. Adding Liquidity = Five Events

Example transaction: [`537412d77d430381c7a3bea677fe30a0c2737ce5a1ebe14cf494026b419ddd37`](https://stellar.expert/explorer/public/tx/537412d77d430381c7a3bea677fe30a0c2737ce5a1ebe14cf494026b419ddd37)

Adding liquidity follows the same one-event-per-field pattern, emitting five `["provide_liquidity", "<field>"]` events:

| Field | Plain Meaning |
|---|---|
| `sender` | The liquidity provider's address. |
| `token_a` | Contract address of the first pool token. |
| `amount_a` | Amount of `token_a` deposited. |
| `token_b` | Contract address of the second pool token. |
| `amount_b` | Amount of `token_b` deposited. |

Source: [`Phoenix-Protocol-Group/phoenix-contracts` — `contracts/pool/src/contract.rs`](https://github.com/Phoenix-Protocol-Group/phoenix-contracts/blob/main/contracts/pool/src/contract.rs) (`provide_liquidity`).

---

## 3. Removing Liquidity = Four Events

Example transaction: [`59a9caa57560450509143c8d0514b69a9138c689f673697c4bf142d4554f1861`](https://stellar.expert/explorer/public/tx/59a9caa57560450509143c8d0514b69a9138c689f673697c4bf142d4554f1861)

Removing liquidity emits four `["withdraw_liquidity", "<field>"]` events:

| Field | Plain Meaning |
|---|---|
| `sender` | The liquidity provider's address. |
| `share_amount` | Amount of LP share tokens burned. |
| `amount_a` | Amount of `token_a` returned. |
| `amount_b` | Amount of `token_b` returned. |

Source: [`Phoenix-Protocol-Group/phoenix-contracts` — `contracts/pool/src/contract.rs`](https://github.com/Phoenix-Protocol-Group/phoenix-contracts/blob/main/contracts/pool/src/contract.rs) (`withdraw_liquidity`).

---

## Why Orbital Does Not Assign `swap.executed` to Phoenix Yet

Orbital's semantic taxonomy deliberately leaves Phoenix pool events unnamed (`semantic: undefined`) today:

1. **Both topic slots are Soroban `String`s, not `Symbol`s.** `resolvableTopicFromXdr()` resolves an `scvString` to `{ kind: "value", type: "string" }` without inspecting its text, so a taxonomy matcher cannot distinguish `["swap", "sender"]` from `["swap", "return_amount"]` or `["provide_liquidity", "sender"]`.
2. **One swap is split across eight separate events.** Tagging each field event as `swap.executed` would over-count every trade by 8x.
3. **The semantic layer never guesses.** Until string-value matching and multi-event correlation are supported, Phoenix events stay unmapped rather than mislabeled.
