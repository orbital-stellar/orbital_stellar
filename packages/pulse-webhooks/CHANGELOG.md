# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- An `exports` map with an `./edge` subpath: `import { verifyWebhookEdge } from "@orbital-stellar/pulse-webhooks/edge"` loads only the Web Crypto verifiers, without the root's Node-only modules (`crypto`, `dns`, `undici`), so it bundles for Cloudflare Workers, Vercel Edge and Deno. The map also exposes `.`, `./package.json` and `./dist/*`, so existing root and deep imports keep working. Type tests check the subpath under `moduleResolution` `bundler` and `NodeNext`, and a test checks the built `dist/edge.js` import graph.
### Fixed

- Deliveries to a hostname no longer fail with `fetch failed` (`Invalid IP address: undefined`) on Node 20+. The pinned DNS lookup now returns an array when Node asks for all addresses.
- `orbital-dlq` reads a real dead-letter queue: `--database-url` (or `DATABASE_URL`) and `--table` point `list`, `dump` and `replay` at a `PostgresDeadLetterStore`, and `replay` marks the entry replayed after re-delivering it. Without a database URL it says on stderr that it is reading an empty in-memory store. `orbital-dlq list` works without the `dlq` prefix (still accepted), and `--help` no longer mentions a `RedisDeadLetterStore` that does not exist.
- The npm package now includes `migrations/` (`001_retry_queue.sql`, `002_dead_letter.sql`), the tables `PostgresRetryQueue` and `PostgresDeadLetterStore` need. The README shows how to apply them from `node_modules/@orbital-stellar/pulse-webhooks/migrations/`.

## [0.2.0] - 2026-09-23

### Added

- Initial CHANGELOG scaffold (#98).

### Changed

### Deprecated

### Removed

### Fixed

### Security
