# Orbital Discord Alerts

A single-process Node.js example that runs an Orbital `EventEngine` watching one or more Stellar accounts (`STELLAR_ADDRESSES`), delivers HMAC-signed events (`WebhookDelivery`) to its own local `/hooks/stellar` receiver, verifies every delivery with `verifyWebhook`, and forwards formatted embeds to a Discord channel (`DISCORD_WEBHOOK_URL`).

## 1. Create a Discord Incoming Webhook

1. Open your Discord server and go to **Server Settings → Integrations → Webhooks**.
2. Click **New Webhook**, pick the channel where alerts should appear, and click **Copy Webhook URL**.
3. Keep the URL secret — anyone with it can post messages to that channel.

## 2. Configure `.env`

Copy `.env.example` to `.env` inside `examples/discord-alerts/`:

```bash
cp examples/discord-alerts/.env.example examples/discord-alerts/.env
```

Fill in each variable:

```dotenv
STELLAR_ADDRESSES=GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7
STELLAR_NETWORK=testnet
WEBHOOK_SECRET=replace-with-a-random-secret
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/<id>/<token>
PORT=3000
```

Startup validates all environment variables before starting the engine and exits with status `1` naming any invalid variable (for example, an empty `WEBHOOK_SECRET`, an invalid G-address in `STELLAR_ADDRESSES`, or a non-`https://` `DISCORD_WEBHOOK_URL`).

## 3. Run Locally

```bash
pnpm --filter orbital-discord-alerts dev
```

You should see:

```text
[discord-alerts] watching 1 address(es) on testnet; receiver listening on http://127.0.0.1:3000/hooks/stellar
```

## 4. Trigger a Testnet Payment from Stellar Laboratory

1. Open [Stellar Laboratory](https://lab.stellar.org/) and switch the network selector to **Testnet**.
2. Fund a source keypair with Friendbot (and your watched `STELLAR_ADDRESSES` keypair if it is new).
3. Under **Transactions → Build Transaction**, add a **Payment** operation sending a small amount of `XLM` to your watched address, sign with the source secret key, and submit.
4. Orbital detects the payment, signs the webhook payload with `WEBHOOK_SECRET`, verifies it on `/hooks/stellar`, and posts an embed to your Discord channel.

### Example Discord Message

For a verified `payment.received` event, Discord renders an embed with the exact amount, asset, sender, recipient, ledger, and transaction hash reported by Orbital:

```text
Payment received: 25.0000000 XLM from GSOURCE…123456 to GWATCH…ABCDEF
┌──────────────────────────────────────────────────────────┐
│ Payment Received                                         │
│                                                          │
│ Amount: 25.0000000 XLM          Asset: XLM               │
│ From:   `GSOURCE...`                                     │
│ To:     `GWATCH...`                                      │
│ Ledger: 55123456                                         │
│ Transaction: `a1b2c3d4...`                               │
│                                                          │
│ Orbital • payment.received • 2026-12-20T12:00:00.000Z    │
└──────────────────────────────────────────────────────────┘
```

- `payment.received` renders a green embed (`Payment Received`).
- `payment.sent` renders a blue embed (`Payment Sent`).
- All other `NormalizedEvent` types render a neutral fallback embed (`Stellar Event: <type>`) containing only the fields present on the event.
- If Discord returns HTTP `429`, the forwarder waits `retry_after` and retries once; other errors are logged without crashing the process.

## Test, Typecheck, and Build

All tests run offline with a mocked `fetch`:

```bash
pnpm --filter orbital-discord-alerts test
pnpm --filter orbital-discord-alerts typecheck
pnpm --filter orbital-discord-alerts build
```
