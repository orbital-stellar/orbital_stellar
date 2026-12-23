# durable-webhooks

A webhook that fails, survives a restart, and ends up in a Postgres dead-letter table.
Events come from a synthetic emitter (a `Watcher` you `emit` on), not the network.

```sh
cp .env.example .env
pnpm --filter orbital-durable-webhooks db:up        # needs Docker
pnpm --filter orbital-durable-webhooks db:migrate
pnpm --filter orbital-durable-webhooks start        # press Ctrl-C within 10 s
pnpm --filter orbital-durable-webhooks start -- --resume
pnpm --filter orbital-durable-webhooks dlq:list
```

Real output with `WEBHOOK_URL=https://httpbin.org/status/200`:

```
$ start (stopped after 6s)
sent one event to 2 URL(s); retries are due in 10s
$ start -- --resume
moved to the dead-letter table
$ dlq:list
1 dead letter(s) for https://httpbin.org/status/500
  #1 attempts=2 2026-12-23T13:47:46.740Z HTTP 500
```

## Watching a retry succeed

`pnpm ... receiver` starts a local server that fails the first `FAILURES` requests.
pulse-webhooks refuses localhost, so expose it through a public HTTPS tunnel and
set `WEBHOOK_URL` to the tunnel address. This path was not run for this README.

## Two problems in pulse-webhooks 0.2.0

- On Node 20+ every delivery to a hostname fails with `fetch failed`. `src/index.ts`
  works around it with `setDefaultAutoSelectFamily(false)`.
- A queued retry's attempt number never advances, so `retries` above 2 retries
  for ever. Keep it at 2.
