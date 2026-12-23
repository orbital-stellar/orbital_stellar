# multi-network-watch

Watch accounts on testnet and mainnet from one `EventEngine`.

```sh
TESTNET_ADDRESSES=G... MAINNET_ADDRESSES=G... pnpm --filter orbital-multi-network-watch start
```

Both take a comma-separated list; see `.env.example`. A status line prints every 30 s.

Real output, after sending 12.5 XLM to a watched testnet account:

```
[testnet] payment.received 12.5000000 XLM
testnet: connected | mainnet: connected
```
