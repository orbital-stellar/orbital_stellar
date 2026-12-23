# contract-tail

Stream any Soroban contract's events to your terminal.

```sh
# testnet demo-emitter
pnpm --filter orbital-contract-tail start -- CBGPM7FULEXM2WO4USIPC6XDJXKFUODU3EFAOVUZTJRAW4EJ2ZUA7PBJ
# Circle CCTP TokenMessengerMinter on mainnet
pnpm --filter orbital-contract-tail start -- CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL --network mainnet --lookback 2000
```

Options: `--network testnet|mainnet` (default testnet), `--rpc-url <url>`, `--lookback <ledgers>`.
Stop with Ctrl-C.

Real output from the mainnet command (long lines cut):

```
tailing CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL on mainnet (Ctrl-C to stop)
```

The demo-emitter only prints when someone calls it, so it can sit silent.

`@orbital-stellar/pulse-core` 0.2.0 does not fill `topics`, `data` or `decodedData`
for contract events; this example reads the JSON values it leaves on `event.raw`.
