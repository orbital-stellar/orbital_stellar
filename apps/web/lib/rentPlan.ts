import { LEDGERS_PER_DAY } from "@/lib/rentShared";

/** Room for network prices to rise before a tank's price limit is too low. */
const PRICE_HEADROOM = 2n;
const MIN_LIMIT_STROOPS = 10_000_000n;
const PRICED_DAYS = 30n;

/** Rent grows evenly with time, so one monthly price gives every other. */
export function priceFor(monthly: bigint, days: number): bigint {
  return (monthly * BigInt(days)) / PRICED_DAYS;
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
