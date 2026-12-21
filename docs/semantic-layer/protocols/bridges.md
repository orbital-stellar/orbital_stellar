# Bridge Events in Plain Terms (CCTP, Axelar, LayerZero / USDT0)

Three bridges move value between Stellar and other chains today: **Circle CCTP**, **Axelar**, and **LayerZero (USDT0)**. All three split a cross-chain transfer across two contracts — a **token** contract (moving value) and a **messaging** contract (carrying the cross-chain payload) — usually inside the same transaction.

## Shared Taxonomy Names

| Shared Name | Plain Meaning |
|---|---|
| `bridge.transfer.sent` | Value left Stellar (burned or locked on the token contract). |
| `bridge.transfer.received` | Value arrived on Stellar (minted or unlocked on the token contract). |
| `bridge.message.sent` | A cross-chain message was dispatched from Stellar by the messaging layer. |
| `bridge.message.approved` | A cross-chain message from another chain was attested/verified on Stellar and is ready to execute. |
| `bridge.message.delivered` | A verified cross-chain message was executed/delivered on Stellar. |

---

## 1. Circle CCTP (USDC)

Circle's Cross-Chain Transfer Protocol burns USDC on the source chain and mints native USDC on the destination chain.

- **MessageTransmitter:** `CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV` ([verified spec](../../../packages/abi-registry/specs/community/CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV.json))
- **TokenMessengerMinter:** `CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL` ([verified spec](../../../packages/abi-registry/specs/community/CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL.json))

### Outbound (Leaving Stellar)

Transaction: [`2c5d1bda94a9beedfbb570c99da63eb0e93e1fe41bd25c390cdf69d5b82f6576`](https://stellar.expert/explorer/public/tx/2c5d1bda94a9beedfbb570c99da63eb0e93e1fe41bd25c390cdf69d5b82f6576)

1. **`message_sent`** on MessageTransmitter (`CACMENFF…`) → **`bridge.message.sent`**
   Dispatches the raw CCTP message bytes for Circle's attestation service to sign.
2. **`deposit_for_burn`** on TokenMessengerMinter (`CAE2G5Z7…`) → **`bridge.transfer.sent`**
   Burns the user's USDC and records the destination domain, mint recipient, amount, and `min_finality_threshold`.

### Inbound (Arriving on Stellar)

Transaction: [`158fcad49e1d6e87d3f6a540ad497d6195b39f5e6834357e132234bfb3910b1e`](https://stellar.expert/explorer/public/tx/158fcad49e1d6e87d3f6a540ad497d6195b39f5e6834357e132234bfb3910b1e)

1. **`mint_and_withdraw`** on TokenMessengerMinter (`CAE2G5Z7…`) → **`bridge.transfer.received`**
   Mints USDC to the Stellar recipient (`mint_recipient`, `amount`, `mint_token`).
2. **`message_received`** on MessageTransmitter (`CACMENFF…`) → **`bridge.message.delivered`**
   Marks the CCTP nonce as used so the message cannot be replayed (`caller`, `source_domain`, `nonce`, `sender`, `finality_threshold_executed`, `message_body`).

*(Field names checked against the verified CCTP specs above and Circle's [cctp-contracts](https://github.com/circlefin/stellar-cctp) source.)*

---

## 2. Axelar (Interchain Token Service + Gateway)

Axelar separates cross-chain token transfers (Interchain Token Service, **ITS**) from general message passing (**Gateway**).

- **Axelar ITS:** `CBDBMIOFHGWUFRYH3D3STI2DHBOWGDDBCRKQEUB4RGQEBVG74SEED6C6` ([verified spec](../../../packages/abi-registry/specs/community/CBDBMIOFHGWUFRYH3D3STI2DHBOWGDDBCRKQEUB4RGQEBVG74SEED6C6.json))
- **Axelar Gateway:** `CD6VSKXB4HY2DWU7EP2PUIYTBJBJ36LDJXEZN4NSXFYF5YP37DDFX6NF` ([verified spec](../../../packages/abi-registry/specs/community/CD6VSKXB4HY2DWU7EP2PUIYTBJBJ36LDJXEZN4NSXFYF5YP37DDFX6NF.json))

> **Important spec note:** The verified Axelar ITS spec (`CBDBMIOF….json`) declares seven standard token events (`approve`, `transfer`, `burn`, `mint`, `clawback`), but does **not** declare its cross-chain `interchain_transfer_sent` or `interchain_transfer_received` events. Their field names below come from the [axelar-amplifier-stellar](https://github.com/axelarnetwork/axelar-amplifier-stellar/blob/main/contracts/stellar-interchain-token-service/src/event.rs) contract source rather than the on-chain spec.

### Outbound (Leaving Stellar)

Transaction: [`253ac8958e2d6930cc35e8fd1be480d561f4095bc43aea5e104685dfb473f48f`](https://stellar.expert/explorer/public/tx/253ac8958e2d6930cc35e8fd1be480d561f4095bc43aea5e104685dfb473f48f)

1. **`interchain_transfer_sent`** on Axelar ITS (`CBDBMIOF…`) → **`bridge.transfer.sent`**
   Logs the `token_id`, `source_address`, `destination_chain` (e.g. `xrpl`), `destination_address`, `amount`, and optional `data`.
2. **`contract_called`** on Axelar Gateway (`CD6VSKXB…`) → **`bridge.message.sent`**
   Emits the cross-chain call payload (`caller`, `destination_chain`, `destination_address`, `payload_hash`, `payload`) for Axelar validators to pick up.

### Inbound (Arriving on Stellar)

Inbound transfers happen in **two separate transactions**:

1. **Approval tx:** [`6a7306eddcf1575dbca80982140a5c1451ab34dd971f87073ad4b5766b5c30b0`](https://stellar.expert/explorer/public/tx/6a7306eddcf1575dbca80982140a5c1451ab34dd971f87073ad4b5766b5c30b0)
   - **`message_approved`** on Axelar Gateway (`CD6VSKXB…`) → **`bridge.message.approved`**
     Records validator-signed approval of the incoming message (`message` struct containing `source_chain`, `message_id`, `source_address`, `contract_address`, `payload_hash`).
2. **Execution tx:** [`fe49beeef34dc36336a336db76b802743c12d5e407288af6878488ad5e0f2cb0`](https://stellar.expert/explorer/public/tx/fe49beeef34dc36336a336db76b802743c12d5e407288af6878488ad5e0f2cb0)
   - **`message_executed`** on Axelar Gateway (`CD6VSKXB…`) → **`bridge.message.delivered`**
     Consumes the approved message on the gateway.
   - **`interchain_transfer_received`** on Axelar ITS (`CBDBMIOF…`) → **`bridge.transfer.received`**
     Delivers the tokens to the Stellar recipient (`source_chain`, `token_id`, `source_address`, `destination_address`, `amount`, `data`).

*(Gateway fields checked against [axelar-amplifier-stellar gateway events](https://github.com/axelarnetwork/axelar-amplifier-stellar/blob/main/contracts/stellar-axelar-gateway/src/event.rs) and the verified gateway spec.)*

---

## 3. LayerZero / USDT0 (OFT + EndpointV2)

USDT0 moves across chains using LayerZero's Omnichain Fungible Token (**OFT**) standard backed by **EndpointV2**. Both contracts embed SEP-48 event definitions in their verified specs.

- **USDT0 OFT:** `CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6` ([verified spec](../../../packages/abi-registry/specs/community/CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6.json))
- **LayerZero EndpointV2:** `CCQLLRE5JBAWYCW3KTWOIWLMFDUOKROQVZNSALQMGOSXNW3ERUOWTZGK` ([verified spec](../../../packages/abi-registry/specs/community/CCQLLRE5JBAWYCW3KTWOIWLMFDUOKROQVZNSALQMGOSXNW3ERUOWTZGK.json))

### Outbound (Leaving Stellar)

Transaction: [`f948b8665b6ad811c5c4b299e31411f2fd46b813e49e3fb742d6ea54e81a560d`](https://stellar.expert/explorer/public/tx/f948b8665b6ad811c5c4b299e31411f2fd46b813e49e3fb742d6ea54e81a560d)

1. **`oft_sent`** (`OFTSent` in spec) on USDT0 OFT (`CBOWOLFS…`) → **`bridge.transfer.sent`**
   Topics: `oft_sent`, `guid` (`bytes_n(32)`), `dst_eid` (`u32`), `from` (`address`). Data map: `amount_sent_ld`, `amount_received_ld`.

### Inbound (Arriving on Stellar)

Inbound LayerZero transfers split verification and delivery across two steps:

1. **Verification tx:** [`0f938dffc0341468801a5f2c18551e915db7483f064bae1343f8ff8a36ebae58`](https://stellar.expert/explorer/public/tx/0f938dffc0341468801a5f2c18551e915db7483f064bae1343f8ff8a36ebae58)
   - **`packet_verified`** (`PacketVerified` in spec) on EndpointV2 (`CCQLLRE5…`) → **`bridge.message.approved`**
     Topics: `packet_verified`, `origin` (`Origin` struct map: `nonce`, `sender`, `src_eid`), `receiver` (`address`). Data map: `payload_hash`.
2. **Delivery + receive tx:** [`91099597601ed973b7cc15dba6d22c8da60be145d3f9d9aa7d070e6069b2f00e`](https://stellar.expert/explorer/public/tx/91099597601ed973b7cc15dba6d22c8da60be145d3f9d9aa7d070e6069b2f00e) (and [`1e13c8fb82f19838aa98f9332c0d8cc4e119b68c88d08efc90011e84fa0b57c1`](https://stellar.expert/explorer/public/tx/1e13c8fb82f19838aa98f9332c0d8cc4e119b68c88d08efc90011e84fa0b57c1))
   - **`packet_delivered`** (`PacketDelivered` in spec) on EndpointV2 (`CCQLLRE5…`) → **`bridge.message.delivered`**
     Topics: `packet_delivered`, `origin` (`Origin` struct map), `receiver` (`address`).
   - **`oft_received`** (`OFTReceived` in spec) on USDT0 OFT (`CBOWOLFS…`) → **`bridge.transfer.received`**
     Topics: `oft_received`, `guid` (`bytes_n(32)`), `src_eid` (`u32`), `to` (`address`). Data map: `amount_received_ld`.
