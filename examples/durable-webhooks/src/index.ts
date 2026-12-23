import { Watcher } from "@orbital-stellar/pulse-core";
import { PostgresRetryQueue, WebhookDelivery } from "@orbital-stellar/pulse-webhooks";
import { setDefaultAutoSelectFamily } from "node:net";
import pg from "pg";
import { parseConfig } from "./config.js";
import { deadLetters } from "./deadLetters.js";

// Workaround for pulse-webhooks 0.2.0 on Node 20+: without this every delivery
// to a hostname fails with "fetch failed" (Invalid IP address: undefined).
setDefaultAutoSelectFamily(false);

const config = parseConfig(process.env);
const pool = new pg.Pool({ connectionString: config.databaseUrl });
const urls = [config.webhookUrl, config.failingUrl].filter((u): u is string => Boolean(u));

// A synthetic emitter stands in for the network, so there is nothing to wait for.
const watcher = new Watcher("demo");
new WebhookDelivery(
  watcher,
  {
    url: urls,
    secret: config.secret,
    // Keep this at 2: in 0.2.0 a queued retry's attempt number does not advance.
    retries: 2,
    backoff: () => 10_000,
    retryQueue: new PostgresRetryQueue(pool),
  },
  deadLetters(pool),
);
watcher.on("webhook.failed", () => console.log("moved to the dead-letter table"));

// `--resume` only drains what an earlier run left in the queue.
if (!process.argv.includes("--resume")) {
  const event = {
    type: "payment.received",
    to: "GDEMO",
    from: "GSENDER",
    amount: "5",
    asset: "XLM",
    timestamp: new Date().toISOString(),
    raw: {},
  };
  watcher.emit("*", event);
  console.log(`sent one event to ${urls.length} URL(s); retries are due in 10s`);
}
