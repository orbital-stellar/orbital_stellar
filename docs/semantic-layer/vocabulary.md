# Shared event vocabulary

A name means the same thing whichever protocol emitted the event.

| Name | What happened | Protocols that map to it |
|---|---|---|
| `swap.executed` | Someone traded one token for another in one pool. | Aquarius pools, Comet, Soroswap pair |
| `swap.route.executed` | Someone made a trade through a router, which may pass through several pools. | Aquarius router, Soroswap router |
| `lp.deposited` | Someone added tokens to a liquidity pool that others trade against. | Aquarius pools, Soroswap pair |
| `lp.withdrawn` | Someone took their tokens back out of a liquidity pool. | Aquarius pools, Soroswap pair |
| `lp.reserves.updated` | The amounts a liquidity pool holds changed. | Aquarius pools, Soroswap pair |
| `lp.pool.created` | A new liquidity pool was set up. | Soroswap factory |
| `loan.supply.deposited` | Someone lent tokens to a lending pool to earn interest. | Blend, Slender |
| `loan.supply.withdrawn` | Someone took lent tokens back. | Blend, Slender |
| `loan.collateral.deposited` | Someone locked tokens as security so they can borrow. | Blend |
| `loan.collateral.withdrawn` | Someone took back tokens they had locked as security. | Blend |
| `loan.borrowed` | Someone took a loan. | Slender |
| `loan.repaid` | Someone paid back some or all of a loan. | Blend, Slender |
| `loan.liquidated` | A loan that was no longer safe was closed by selling its security. | Slender |
| `loan.flash_loan.executed` | Someone borrowed and repaid within a single transaction. | Slender |
| `oracle.price.updated` | A price feed published a new price. | Reflector |
| `bridge.transfer.sent` | Tokens left Stellar for another blockchain. | Axelar ITS, CCTP, USDT0 |
| `bridge.transfer.received` | Tokens arrived on Stellar from another blockchain. | Axelar ITS, CCTP, USDT0 |
| `bridge.message.sent` | A message was sent to another blockchain. | Axelar gateway, CCTP, LayerZero |
| `bridge.message.approved` | A message from another blockchain was checked and accepted. | Axelar gateway, LayerZero |
| `bridge.message.delivered` | An accepted message reached the contract it was meant for. | Axelar gateway, CCTP, LayerZero |
| `vault.deposited` | Someone put tokens into a vault that manages them. | None yet |
| `vault.withdrawn` | Someone took tokens out of a vault. | DeFindex |
| `vault.created` | A new vault was set up. | DeFindex |
| `vault.strategy.deposited` | A vault's money was put to work in a strategy. | DeFindex |
| `vault.strategy.withdrawn` | A vault took money back from a strategy. | DeFindex |
| `asset.transferred` | Tokens moved from one address to another. | Any SEP-41 token |
| `asset.minted` | New tokens were created. | Any SEP-41 token |
| `asset.burned` | Tokens were destroyed. | Any SEP-41 token |
| `asset.clawed_back` | The token issuer took tokens back from a holder. | Any SEP-41 token |

`lp.deposited` and `lp.withdrawn` are reused from `pulse-core`'s events for
Stellar's classic liquidity pools, as the schema's naming rules require.

## Two rules

1. A router event and the pool events of the same trade have different names
   (`swap.route.executed` and `swap.executed`), so adding up `swap.executed`
   never counts a trade twice.
2. The shared parameter names `account`, `asset`, `token_in`, `token_out`,
   `amount`, `amount_in` and `amount_out` are used only when the field means
   exactly that. Otherwise the protocol's own field name is kept, such as
   Soroswap's `amount_0_in`.
