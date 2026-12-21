import type { NormalizedEvent, PaymentEvent } from "@orbital-stellar/pulse-core";

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title: string;
  description?: string;
  color: number;
  fields: DiscordEmbedField[];
  timestamp?: string;
  footer?: { text: string };
}

export interface DiscordWebhookPayload {
  content: string;
  embeds: [DiscordEmbed];
}

const COLOR_PAYMENT_RECEIVED = 0x22c55e; // green
const COLOR_PAYMENT_SENT = 0x3b82f6; // blue
const COLOR_GENERIC = 0x64748b; // slate

function shortAddress(address: string): string {
  if (address.length <= 16) return address;
  return `${address.slice(0, 6)}…${address.slice(-6)}`;
}

function formatPayment(event: PaymentEvent, direction: "received" | "sent"): DiscordWebhookPayload {
  const isReceived = direction === "received";
  const amountDisplay = `${event.amount} ${event.asset}`;
  const fields: DiscordEmbedField[] = [
    { name: "Amount", value: amountDisplay, inline: true },
    { name: "Asset", value: event.asset, inline: true },
    { name: "From", value: `\`${event.from}\``, inline: false },
    { name: "To", value: `\`${event.to}\``, inline: false },
  ];

  if (event.memo) {
    fields.push({ name: "Memo", value: event.memo, inline: true });
  }
  if (event.ledger !== undefined) {
    fields.push({ name: "Ledger", value: String(event.ledger), inline: true });
  }
  if (event.txHash) {
    fields.push({ name: "Transaction", value: `\`${event.txHash}\``, inline: false });
  }

  return {
    content: isReceived
      ? `Payment received: ${amountDisplay} from ${shortAddress(event.from)} to ${shortAddress(event.to)}`
      : `Payment sent: ${amountDisplay} from ${shortAddress(event.from)} to ${shortAddress(event.to)}`,
    embeds: [
      {
        title: isReceived ? "Payment Received" : "Payment Sent",
        color: isReceived ? COLOR_PAYMENT_RECEIVED : COLOR_PAYMENT_SENT,
        fields,
        timestamp: event.timestamp,
        footer: { text: `Orbital • ${event.type}` },
      },
    ],
  };
}

function formatGeneric(event: NormalizedEvent): DiscordWebhookPayload {
  const record = event as Record<string, unknown>;
  const fields: DiscordEmbedField[] = [
    { name: "Event Type", value: `\`${event.type}\``, inline: true },
  ];

  if (typeof record.amount === "string" && typeof record.asset === "string") {
    fields.push({ name: "Amount", value: `${record.amount} ${record.asset}`, inline: true });
  } else {
    if (typeof record.amount === "string") {
      fields.push({ name: "Amount", value: record.amount, inline: true });
    }
    if (typeof record.asset === "string") {
      fields.push({ name: "Asset", value: record.asset, inline: true });
    }
  }

  const addressKeys: Array<[string, string]> = [
    ["from", "From"],
    ["to", "To"],
    ["source", "Account"],
    ["account", "Account"],
    ["contractId", "Contract"],
  ];
  for (const [key, label] of addressKeys) {
    const val = record[key];
    if (typeof val === "string" && val.length > 0) {
      fields.push({ name: label, value: `\`${val}\``, inline: false });
    }
  }

  if (typeof record.ledger === "number") {
    fields.push({ name: "Ledger", value: String(record.ledger), inline: true });
  }
  if (typeof record.txHash === "string" && record.txHash.length > 0) {
    fields.push({ name: "Transaction", value: `\`${record.txHash}\``, inline: false });
  }

  return {
    content: `Stellar event: ${event.type}`,
    embeds: [
      {
        title: `Stellar Event: ${event.type}`,
        color: COLOR_GENERIC,
        fields,
        timestamp: event.timestamp,
        footer: { text: `Orbital • ${event.type}` },
      },
    ],
  };
}

/**
 * Formats a verified Orbital `NormalizedEvent` into a Discord incoming webhook
 * JSON payload (`content` + `embeds`). All amounts and assets are taken
 * directly from the event without inventing defaults.
 */
export function formatDiscordMessage(event: NormalizedEvent): DiscordWebhookPayload {
  if (event.type === "payment.received") {
    return formatPayment(event, "received");
  }
  if (event.type === "payment.sent") {
    return formatPayment(event, "sent");
  }
  return formatGeneric(event);
}
