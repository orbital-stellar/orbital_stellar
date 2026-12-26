# orbital/web

**The public Orbital site** - landing page, documentation, and live testnet demos. Built with Next.js 16, Tailwind CSS, and Framer Motion. Also hosts the marketing-demo API routes (`/api/events/[address]`, `/api/webhook-sample`) that power the on-page sandbox.

## Running locally

```bash
pnpm install
cp apps/web/.env.example apps/web/.env.local
pnpm --filter orbital/web dev
```

The site runs on `http://localhost:3000`. See [Environment](#environment) for what
each variable in `.env.local` does.

## Environment

Copy [`.env.example`](./.env.example) to `.env.local` and fill in what you need.
Every variable is optional for browsing the site locally. The registry pages read
the public testnet registry with the defaults below.

| Variable | Required | Values | Default when unset | Purpose |
|---|---|---|---|---|
| `NEXT_PUBLIC_NETWORK` | no | `testnet` \| `mainnet` | `testnet` | Network name shown in the live demo's notice (`components/LiveDemo.tsx`). The shared `EventEngine` (`lib/engine.ts`) watches both networks whatever this says. |
| `DEMO_EMITTER_CONTRACT_ID` | **yes in production**, for fire-event | contract ID | local development only: `contracts/deployed.testnet.json` | Demo-emitter contract. See [the manifest fallback](#the-manifest-fallback-is-local-development-only). |
| `DEMO_EMITTER_SECRET` | for fire-event | Stellar secret | none, fire-event reports itself unconfigured | **Secret.** Server-only invoker for `ping()`, never exposed to the client. |
| `DEMO_EMITTER_RPC_URL` | no | URL | `https://soroban-testnet.stellar.org` | Soroban RPC endpoint for fire-event. |
| `DEMO_EMITTER_NETWORK_PASSPHRASE` | no | passphrase | testnet passphrase | The demo path refuses to sign on mainnet. |
| `UPSTASH_REDIS_REST_URL` | for fire-event, SSE, webhook-sample, docs search | URL | none, those features answer 503 `rate_limiter_not_configured` | Shared Upstash Redis REST URL (serverless rate limit). |
| `UPSTASH_REDIS_REST_TOKEN` | for fire-event, SSE, webhook-sample, docs search | token | none, those features answer 503 `rate_limiter_not_configured` | **Secret.** Shared Upstash Redis REST token. |
| `TRUSTED_PROXY_HOPS` | non-Vercel only | positive integer | `0`, so `x-forwarded-for` is not trusted | Number of reverse proxies in front of the app. See [Client identification](#client-identification). |
| `ORBITAL_NETWORK` | no | `testnet` \| `mainnet` | `testnet` | Picks the stellar.expert links on registry and worker pages (`lib/registry.ts`, `lib/workers.ts`, `app/registry/[contractId]/page.tsx`) and the network the spec verification job checks against. |
| `ORBITAL_RPC_URL` | no | URL | `https://soroban-testnet.stellar.org` | Soroban RPC for the registry explorer's on-chain client and event reads (`lib/registry.ts`, `lib/registryEvents.ts`) and for spec verification. |
| `ORBITAL_NETWORK_PASSPHRASE` | no | passphrase | testnet passphrase | Passphrase for the registry explorer's on-chain client (`lib/registry.ts`). |
| `ORBITAL_REGISTRY_TESTNET_RPC_URL` | no | URL | `https://soroban-testnet.stellar.org` | Soroban RPC for the hosted registry API (`lib/hostedRegistryApi.ts`) and the spec route (`app/api/registry-data/spec/[contractId]/route.ts`). Also read by `@orbital-stellar/abi-registry`'s default client. |
| `ORBITAL_REGISTRY_TESTNET_CONTRACT_ID` | no | contract ID | `CDJGK3KJMLQK6EVGOMIOQT35IFT2BTDVWC4ICEAXR7WBFTDGOP7FGXCV` | Registry contract for the spec route and `@orbital-stellar/abi-registry`'s default client. Read as `process.env[name]`, not `process.env.NAME`. |
| `ORBITAL_REGISTRY_PUBLISHER_ADDRESS` | no | Stellar account | `GBBHYIMKT43UAFUG2F4QHSJK25Q2AZSA3RRB6JSHUABDAXMQARGJZYHG` | Publisher whose registry entries are trusted, for the same two readers. |
| `ORBITAL_HOSTED_REGISTRY_BASE_URL` | no | URL | empty, hosted lookup skipped | Read by `@orbital-stellar/abi-registry`'s default client. When set, it tries the hosted registry before the chain. |
| `MOONPAY_PUBLISHABLE_KEY` | for paying rent by card | `pk_test_...` while tanks are on testnet, `pk_live_...` on mainnet | none, the card button is hidden | MoonPay key in the checkout link (`lib/rentCard.ts`). A key for the wrong network counts as unset. |
| `MOONPAY_SECRET_KEY` | for paying rent by card | matching `sk_test_...` or `sk_live_...` | none, the card button is hidden | **Secret.** Signs the checkout link. |
| `GITHUB_TOKEN` | no | token | none, no-op reporter | **Secret.** With `GITHUB_REPO`, lets the spec verification job open issues for failed checks (`lib/registry.ts`, `getIssueReporter()`). |
| `GITHUB_REPO` | no | `owner/name` | none, no-op reporter | Repository those issues are opened in. Needs `GITHUB_TOKEN`. |

Set by the platform, not by you:

| Variable | Set by | Purpose |
|---|---|---|
| `NODE_ENV` | Next.js | `production` turns on console alerts for the verification job and decides production when `VERCEL_ENV` is unset. `development` relaxes the CSP for React Refresh (`next.config.js`). |
| `VERCEL_ENV` | Vercel | When set, `production` is what counts as production for the demo-emitter manifest fallback (`lib/fireDemoEvent.ts`). |

### The manifest fallback is local-development only

`contracts/deployed.testnet.json` lives outside `apps/web` and is not traced into the
serverless bundle, so it is never present in a deployed build. Relying on it in production
made the demo report itself unconfigured with nothing logged (#1030). In production
`DEMO_EMITTER_CONTRACT_ID` is therefore required, and the fallback is skipped entirely.

`GET /api/demo/config` returns `{ configured, status, reason? }`, where `status` is:

| `status` | Meaning |
|---|---|
| `ok` | Contract ID and secret both resolved. |
| `unconfigured` | Nothing is set — the feature is deliberately off in this environment. |
| `unreadable` | A deployment manifest exists but could not be read or parsed. |

## Rent

`/rent` checks any contract's remaining time and price, and manages rent tanks
(`contracts/rent`). The browser only signs: `/api/rent/prepare` builds each
transaction and `/api/rent/submit` relays it, refusing anything but calls to
Orbital's rent contracts and direct extensions.

**Extend it now** adds time to any contract at any moment, on testnet or mainnet.
It does not use a tank: the visitor's own wallet pays the network to extend the
contract's instance and code (and its shared code reference, if it has one). The
site never holds the money. On networks listed in `RENT_EXTENDERS`
(`lib/rentShared.ts`, testnet for now) the extension goes through Orbital's
`rent/extender` contract, whose event proves it went through Orbital. Elsewhere it uses
the network's `ExtendFootprintTTL` operation, which carries no such proof, and
the receipt says so. The page lists a contract's extensions through Orbital over
the last week, with the time added read from the network's own record. Anyone can
[check one without this site](../../contracts/README.md#verify-an-extension-yourself).

Days are added to whatever is left, up to 180 in total. Prices shown include the margin
the network's simulation adds; the receipt shows the rent really charged. A tank
does not notice time added this way and still renews on its own schedule.

Card providers cannot pay a contract, so `/rent/<tank>/pay` makes a one-time
account in the sponsor's browser. MoonPay delivers XLM to it and the page
forwards the money to the tank. The page can be closed and reopened at any point
without losing the payment or paying twice. The key cannot be read or copied,
even by the page, and this server never has it, so if the sponsor clears their
browser data before the money is forwarded, it is lost.

Two scripts run outside the site:

- `scripts/rent-keeper.mjs` renews every tank that pays for its own renewal.
  Savings and tolls do nothing until somebody runs one.
  `.github/workflows/rent-keeper.yml` runs it for the testnet tanks every six
  hours.
- `scripts/rent-receipts.mjs` sends a signed webhook for every payment and
  renewal of a tank.

Receipt pages read the network's own record, which it keeps for about seven days.

## Client identification

Every per-IP limit below is keyed on `clientIp()` in `lib/demo-limits.ts`. Forwarding headers are
client-settable unless something in front of the app overwrites them, so trust is explicit:

1. **On Vercel** — `x-vercel-forwarded-for` is stamped by the edge from the real socket peer on every
   request and cannot be forged. Nothing to configure.
2. **Behind your own proxy** — set `TRUSTED_PROXY_HOPS` to the number of proxies that append to
   `X-Forwarded-For` (usually `1`). The Nth segment from the right is used; the client-controlled prefix
   is ignored.
3. **Unset** — `X-Forwarded-For` is ignored entirely and all unidentified callers share a single
   rate-limit bucket.

Case 3 over-limits anonymous traffic rather than under-limiting it. That is deliberate: `DEMO_EMITTER_SECRET`
signs real testnet transactions, so a misconfigured deploy must throttle everyone rather than let anyone
mint unlimited buckets by rotating a header. `x-real-ip` is not consulted — it carries no append semantics,
so a directly-reachable origin cannot distinguish a proxy-set value from a client-set one.

## Demo limits

The on-page demos are intentionally sandboxed so they don't burn Vercel resources. All four limiters
below are backed by the same shared Upstash Redis client (`lib/upstashRedis.ts`) — apps/web runs on
serverless, so an in-memory counter is per-instance and the effective ceiling becomes (configured limit)
x (live instances), which is not a limit at all.

- **`/api/events/[address]`** and **`/api/contracts/[contractId]`** - 1 concurrent SSE stream per IP
  (`acquireStream`), 25-second max duration per stream. Backed by a Redis counter, not a rate window, since
  it tracks concurrently-open streams rather than a request rate.
- **`/api/webhook-sample`** - 1 signing request per IP every 20 seconds (`checkWebhookCooldown`).
- **`/api/demo/fire-event`** - 1 on-chain fire per IP every 10 seconds via Upstash Redis
  (`lib/fireEventRateLimit.ts`).

**Fail-closed vs. best-effort**, when Upstash is unconfigured (`UPSTASH_REDIS_REST_URL` /
`UPSTASH_REDIS_REST_TOKEN` unset):

- `fire-event`, the SSE routes, and `/api/webhook-sample` **fail closed** (`503`): none of these are
  protection you can afford to lose silently — `fire-event` signs real testnet transactions with a funded
  key, and unbounded SSE concurrency is unbounded server resource usage.
- **`/api/docs/search`** (also gated by `checkWebhookCooldown`) **fails open** instead: it deliberately lets
  search through unlimited when Redis is down, because search touches no funds and the corpus is
  build-time-static and parsed once per process, so an unbounded query rate is bounded CPU, not an open
  liability. This limiter is **best-effort abuse mitigation, not a protection boundary** — see the comment
  in `app/api/docs/search/route.ts`.

When a limit trips, the route returns `429` with a JSON envelope (`{ error: "demo_limit_reached", reason, message, upgradeUrl }`) and the demo components surface an "Upgrade to Orbital Cloud" call-to-action. Tune the numbers in `lib/demo-limits.ts`.

## Structure

| Path | Purpose |
|---|---|
| `app/` | Next.js App Router pages, layouts, and `/api/*` route handlers |
| `components/` | Reusable UI components |
| `content/` | Markdown-sourced content (docs, blog posts) rendered via `gray-matter` + `marked` |
| `lib/` | Utilities - content loaders, demo engine singleton, rate limits, env validation |

## Content authoring

Documentation pages are authored in Markdown under `content/`. Frontmatter is parsed by `gray-matter`; body is rendered by `marked`. To add a new page:

1. Drop a `.md` file into the appropriate `content/` subdirectory.
2. Register it in `lib/docroutes.ts` under the relevant section - this controls the sidebar order, search indexing, and static route generation. Pages not registered there will not appear in the sidebar or search results.

## Styling

Tailwind CSS 4 is configured in `tailwind.config.ts`. Use utility classes directly; avoid authoring bespoke CSS modules. Design tokens (color palette, typography scale) are defined in the Tailwind config.

## Deployment

The site is deployed via Vercel from the `main` branch. Preview deploys run automatically on pull requests.

## Contributing

Content corrections, typo fixes, and new tutorial pages are welcome. For larger changes (new sections, design overhauls) open an issue first - the design system is intentionally constrained.

## License

MIT
