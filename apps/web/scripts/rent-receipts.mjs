#!/usr/bin/env node
/**
 * Sends a signed webhook for every payment and renewal of one rent tank, so a
 * developer gets the receipt even when nobody was watching.
 *
 *   RECEIPT_URL=https://example.com/hooks RECEIPT_SECRET=... \
 *     node apps/web/scripts/rent-receipts.mjs <tank id>
 *
 * Check deliveries with `verifyWebhook` from @orbital-stellar/pulse-webhooks.
 */
import { EventEngine, Watcher } from "@orbital-stellar/pulse-core";
import { WebhookDelivery } from "@orbital-stellar/pulse-webhooks";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";

const NETWORK = process.env.RENT_NETWORK ?? "testnet";
const RPC_URL = process.env.RENT_RPC_URL ?? "https://soroban-testnet.stellar.org";
const TANKS =
  process.env.RENT_TANK_CONTRACT_ID ?? "CBYFNALAVVODT3HLTOTVQXW5SBSZ3GYPP5N747WXAF33XHGUO6LRNC3X";
const SITE = process.env.RENT_SITE_URL ?? "http://localhost:3000";
const { RECEIPT_URL, RECEIPT_SECRET } = process.env;
const tank = process.argv[2];

if (!RECEIPT_URL || !RECEIPT_SECRET || !/^\d+$/.test(tank ?? "")) {
  console.error("Usage: RECEIPT_URL=https://... RECEIPT_SECRET=... rent-receipts.mjs <tank id>");
  process.exit(1);
}

/** Field names of the topics after the event name, as the contract declares them. */
const TOPIC_FIELDS = {
  opened: ["tank", "target"],
  funded: ["tank", "funder"],
  paid: ["tank", "payer"],
  renewed: ["tank", "target"],
  refunded: ["tank", "funder"],
  code_approved: ["tank", "target"],
};

/** Contract values as JSON: big numbers become strings, bytes become hex. */
function plain(value) {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

const decode = (base64) => plain(scValToNative(xdr.ScVal.fromXDR(base64, "base64")));

function toReceipt(event) {
  const [kind, ...topics] = event.topics.map(decode);
  const fields = TOPIC_FIELDS[kind];
  if (!fields) return null;
  return {
    type: "rent.receipt",
    id: event.eventId,
    kind,
    network: NETWORK,
    ledger: event.ledger,
    transaction: event.txHash,
    timestamp: event.timestamp,
    receiptUrl: `${SITE}/rent/receipt/${event.txHash}`,
    ...Object.fromEntries(fields.map((field, i) => [field, topics[i]])),
    // Amounts are stroops: 10,000,000 to the XLM.
    ...(typeof event.data === "string" ? decode(event.data) : plain(event.data)),
    // WebhookDelivery only sends events that carry `raw`; the receipt is complete without it.
    raw: null,
  };
}

const engine = new EventEngine({ network: NETWORK, soroban: { rpcUrl: RPC_URL } });
const receipts = new Watcher(`rent-tank-${tank}`);
const delivery = new WebhookDelivery(receipts, { url: RECEIPT_URL, secret: RECEIPT_SECRET });
receipts.on("webhook.failed", (failure) => console.error("not delivered:", failure.raw));

const tankTopic = nativeToScVal(BigInt(tank), { type: "u64" }).toXDR("base64");
engine
  .subscribeContract({
    filters: [{ type: "contract", contractIds: [TANKS], topics: [["*", tankTopic, "**"]] }],
  })
  .on("contract.emitted", (event) => {
    const receipt = toReceipt(event);
    if (!receipt) return;
    console.log(JSON.stringify(receipt));
    receipts.emit("*", receipt);
  });
engine.start();
console.log(`Sending receipts of tank ${tank} to ${new URL(RECEIPT_URL).host}`);

process.on("SIGINT", () => {
  engine.stop();
  delivery.stop();
  process.exit(0);
});
