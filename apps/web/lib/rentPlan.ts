import { LEDGERS_PER_DAY, MAX_LEDGERS } from "@/lib/rentShared";

/** Room for network prices to rise before a tank's price limit is too low. */
const PRICE_HEADROOM = 2n;
const MIN_LIMIT_STROOPS = 10_000_000n;
const PRICED_DAYS = 30n;

/** Rent grows evenly with time, so one monthly price gives every other. */
export function priceFor(monthly: bigint, days: number): bigint {
  return (monthly * BigInt(days)) / PRICED_DAYS;
}

/** One ledger entry a contract needs: ledgers left, and stroops per 30 days. */
export type EntryPrice = {
  left: number;
  /** `null` when it is already paid up as far ahead as the network allows. */
  monthly: bigint | null;
};

/** Stroops to keep every entry live for 30 days, or `null` if one is full. */
export function monthlyPrice(entries: EntryPrice[]): bigint | null {
  let total = 0n;
  for (const { monthly } of entries) {
    if (monthly === null) return null;
    total += monthly;
  }
  return total;
}

/**
 * How far ahead to pay so that a contract lives `days` longer than it would
 * now, or `null` if the network has less than a day of room. The entry that
 * expires first decides, because the contract stops with it.
 */
export function extensionTarget(left: number[], days: number): number | null {
  const first = Math.min(...left);
  const extendTo = Math.min(first + days * LEDGERS_PER_DAY, MAX_LEDGERS);
  return extendTo - first < LEDGERS_PER_DAY ? null : extendTo;
}

/** Entries that already live past `extendTo` cost nothing. */
export function extensionPrice(entries: EntryPrice[], extendTo: number): bigint {
  const month = PRICED_DAYS * BigInt(LEDGERS_PER_DAY);
  return entries.reduce(
    (sum, { left, monthly }) =>
      sum + ((monthly ?? 0n) * BigInt(Math.max(0, extendTo - left))) / month,
    0n,
  );
}

/**
 * The most one renewal may cost. Whoever renews is offered a price that climbs
 * towards this and takes it once it covers their cost, so a generous limit is
 * not what people end up paying.
 */
export function suggestedLimit(monthly: bigint, periodDays: number): bigint {
  const limit = priceFor(monthly, periodDays) * PRICE_HEADROOM;
  return limit > MIN_LIMIT_STROOPS ? limit : MIN_LIMIT_STROOPS;
}

type Funds = {
  usage: bigint;
  balance: bigint;
  autopay: bigint;
  ownerSavings: bigint;
  period: number;
};

/** Whole renewals a tank can pay for at today's price. */
export function renewalsCovered(tank: Funds, monthly: bigint): number {
  const price = priceFor(monthly, Math.round(tank.period / LEDGERS_PER_DAY));
  if (price <= 0n) return 0;
  const own = tank.usage + tank.balance;
  if (tank.autopay <= 0n) return Number(own / price);
  // Savings add at most `autopay` to each renewal and can run out.
  let left = own;
  let savings = tank.ownerSavings;
  let renewals = 0;
  while (renewals < 100) {
    const missing = left >= price ? 0n : price - left;
    if (missing > tank.autopay || missing > savings) break;
    left = left >= price ? left - price : 0n;
    savings -= missing;
    renewals += 1;
  }
  return renewals;
}
