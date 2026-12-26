/** Rent types and helpers safe to use in the browser. */

export type RentNetwork = "testnet" | "mainnet";

export const NETWORK_PASSPHRASES: Record<RentNetwork, string> = {
  testnet: "Test SDF Network ; September 2015",
  mainnet: "Public Global Stellar Network ; September 2015",
};

/** The deployed rent contracts. `null` until the service is on that network. */
export const RENT_CONTRACTS: Record<RentNetwork, { tanks: string; tollGate: string } | null> = {
  testnet: {
    tanks: "CBYFNALAVVODT3HLTOTVQXW5SBSZ3GYPP5N747WXAF33XHGUO6LRNC3X",
    tollGate: "CBQ5JYDD6BOEGB33YSCD5XHUIKX7CGDSPXD3IEFP6IA5RIDNLDKXP5ZV",
  },
  mainnet: null,
};

/**
 * The contract that extensions go through, so that anyone can see Orbital made
 * them (`contracts/rent/extender`). `null` until it is on that network;
 * extensions there use the network's own operation and carry no such proof.
 */
export const RENT_EXTENDERS: Record<RentNetwork, string | null> = {
  testnet: "CCRZGKZPQEIW56MRMWHHXOA2GPPFBUSCSBM5HM4MDPGFZQHY6HQF4OCU",
  mainnet: null,
};

/** Deployed before the current extender. Still ours, so their receipts stay valid. */
export const EARLIER_EXTENDERS: Record<RentNetwork, string[]> = {
  testnet: ["CA2UEIJ5D4S2DDFMEIS24LGEXZUGAQWP7GOZTREJRAGN6KNOBYW3GYSO"],
  mainnet: [],
};

/** How to check an extension without trusting this site. */
export const VERIFY_URL =
  "https://github.com/orbital-stellar/orbital_stellar/blob/main/contracts/README.md#verify-an-extension-yourself";

/** Where tanks can be opened and paid today. */
export const TANK_NETWORK: RentNetwork = "testnet";

export const LEDGERS_PER_DAY = 17_280;
const SECONDS_PER_LEDGER = 5;
export const PERIOD_CHOICES_DAYS = [30, 60, 90, 120, 180] as const;
/** The network keeps nothing live for longer than this. */
export const MAX_LEDGERS = 3_110_399;

/**
 * Card providers only deliver to ordinary accounts, so card money passes
 * through one made for that payment. The network holds 1 XLM in every account
 * and the forwarding transaction costs a little.
 */
export const CARD_OVERHEAD_STROOPS = 15_000_000n;
/** MoonPay sells no less than about 42.5 XLM; this leaves room for costs. */
export const CARD_MIN_XLM = 45;

/** MoonPay takes whole numbers only, so this rounds up. */
export function cardPurchaseXlm(xlm: number): number {
  return Math.ceil(xlm + Number(CARD_OVERHEAD_STROOPS) / 10_000_000);
}

const STROOPS = 10_000_000n;

/** Exact stroops for a decimal XLM amount, or `null` if it is not one. */
export function parseXlm(value: string): bigint | null {
  const match = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(value.trim());
  if (!match) return null;
  return BigInt(match[1]!) * STROOPS + BigInt((match[2] ?? "").padEnd(7, "0"));
}

export function formatXlm(stroops: bigint | string, decimals = 2): string {
  const value = BigInt(stroops);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const fraction = (abs % STROOPS).toString().padStart(7, "0").slice(0, decimals);
  const trimmed = fraction.replace(/0+$/, "");
  const whole = (abs / STROOPS).toLocaleString("en-US");
  return `${negative ? "-" : ""}${whole}${trimmed ? `.${trimmed}` : ""}`;
}

export function daysOf(ledgers: number): number {
  return ledgers / LEDGERS_PER_DAY;
}

/** Whole days for people: never rounds up, because running out early hurts. */
export function describeDays(ledgers: number): string {
  if (ledgers <= 0) return "0 days";
  const days = Math.floor(daysOf(ledgers));
  if (days === 0) return "less than a day";
  return days === 1 ? "1 day" : `${days} days`;
}

/** Estimated calendar date of a ledger. */
export function dateOfLedger(ledger: number, currentLedger: number, now = Date.now()): string {
  return new Date(now + (ledger - currentLedger) * SECONDS_PER_LEDGER * 1000)
    .toISOString()
    .slice(0, 10);
}

export function shortId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-6)}` : id;
}

export function explorerUrl(network: RentNetwork, kind: "tx" | "contract", id: string): string {
  return `https://stellar.expert/explorer/${network === "mainnet" ? "public" : "testnet"}/${kind}/${id}`;
}

export function receiptPath(hash: string, network: RentNetwork): string {
  return `/rent/receipt/${hash}${network === TANK_NETWORK ? "" : `?network=${network}`}`;
}

/** Amounts are stroops as decimal strings, so they survive JSON. */
export type RentAction =
  | { action: "open"; target: string; periodDays: number; maxReward: string }
  | { action: "set_terms"; tank: number; periodDays: number; maxReward: string }
  | { action: "set_toll"; tank: number; toll: string }
  | { action: "set_autopay"; tank: number; limit: string }
  | { action: "save" | "withdraw"; amount: string }
  | { action: "fund" | "pay"; tank: number; amount: string }
  | { action: "refund" | "renew"; tank: number }
  | { action: "approve"; tank: number; code: string }
  | ExtendAction;

/** Buys time for a contract directly from the network, without a tank. */
export type ExtendAction = {
  action: "extend";
  contract: string;
  days: number;
  network: RentNetwork;
};

export type ReceiptLine = {
  kind:
    | "renewed"
    | "extended"
    | "funded"
    | "paid"
    | "saved"
    | "withdrawn"
    | "refunded"
    | "opened"
    | "code_approved";
  tank?: number;
  /** The contract the money was for. */
  target?: string;
  /** Who paid, saved, withdrew or was refunded. */
  account?: string;
  amount?: string;
  /** Whose money a renewal used. */
  sources?: { usage: string; funders: string; savings: string };
  renewedAt?: number;
  liveUntil?: number;
  /** Ledgers gained, from the network's own record of the change. */
  added?: number;
};

export type Receipt = {
  hash: string;
  network: RentNetwork;
  ledger: number;
  paidAt: string;
  /** Whether one of Orbital's contracts recorded it, rather than only the network. */
  throughOrbital: boolean;
  lines: ReceiptLine[];
};

export const RECEIPT_TITLES: Record<ReceiptLine["kind"], string> = {
  renewed: "Contract renewed",
  extended: "Contract extended",
  funded: "Refundable contribution",
  paid: "Rent payment",
  saved: "Added to savings",
  withdrawn: "Withdrawn from savings",
  refunded: "Contribution refunded",
  opened: "Rent tank opened",
  code_approved: "New code approved",
};
