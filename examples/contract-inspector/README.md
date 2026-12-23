# contract-inspector

Print any Soroban contract's functions and event schema.

```sh
pnpm --filter orbital-contract-inspector start -- CA54LVHMAY7HGLMVPN4W72XJB4OGKVZBZX26FWN6JD4P3HJFWQUQEHJO --network mainnet
```

Options: `--network testnet|mainnet` (default testnet), `--rpc-url <url>`, `--json`.
Exit codes: 0 printed, 1 bad usage or lookup error, 2 no embedded spec.

Real output:

```
CA54LVHMAY7HGLMVPN4W72XJB4OGKVZBZX26FWN6JD4P3HJFWQUQEHJO (from registry)

Functions (6)
  __constructor(new_admin: address, new_deposit_asset: address, new_escrow: address) -> void
  upgrade(hash: bytes32) -> void
  update_admin(new_admin: address) -> void
  set_status(new_status: bool) -> void
  deposit(from: address, amount: u128, referral_id: option<string>) -> u64
  withdraw(from: address, amount: u128) -> result<(), ContractErrors>

Events (4)
  ContractAdminEvent  topics[event_name: symbol, prefix_topic_1: symbol]  data[address: address]
  ContractStatusEvent  topics[event_name: symbol, prefix_topic_1: symbol]  data[paused: bool]
  DepositEvent  topics[event_name: symbol, prefix_topic_1: symbol]  data[deposit_id: u64, owner: address, amount: u128, started_at: u64, referral_id: option<string>]
  WithdrawEvent  topics[event_name: symbol, prefix_topic_1: symbol]  data[amount: u128, owner: address]
```

Known limit in `@orbital-stellar/abi-registry` 0.2.0: contracts whose spec uses the
raw `Val` type, such as Circle CCTP MessageTransmitter
(`CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV`), stop with
`Unsupported Soroban spec type for auto-discovery: "scSpecTypeVal"`.
