import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import HealthPanel from "@/components/rent/HealthPanel";
import { PayPanel } from "@/components/rent/actions";
import styles from "@/components/rent/rent.module.css";
import { entryPrices, getHealth, getTank } from "@/lib/rent";
import { cardPaymentsEnabled } from "@/lib/rentCard";
import { monthlyPrice, priceFor } from "@/lib/rentPlan";
import { LEDGERS_PER_DAY, TANK_NETWORK, formatXlm, parseXlm, shortId } from "@/lib/rentShared";
import { getLabelRecords } from "@/lib/registryData";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Sponsor a contract - Orbital",
  description: "Help keep a Stellar contract running.",
};

export default async function PayPage({
  params,
  searchParams,
}: {
  params: Promise<{ tank: string }>;
  searchParams: Promise<{ xlm?: string | string[] }>;
}) {
  const { tank: raw } = await params;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const tank = await getTank(Number(raw)).catch(() => null);
  if (!tank) notFound();
  const health = await getHealth(TANK_NETWORK, tank.target).catch(() => null);
  const prices = health ? await entryPrices(TANK_NETWORK, health).catch(() => null) : null;
  const monthly = prices && monthlyPrice(prices);
  const days = Math.round(tank.period / LEDGERS_PER_DAY);
  const price = monthly === null ? null : priceFor(monthly, days);

  const { xlm } = await searchParams;
  const asked = typeof xlm === "string" && parseXlm(xlm) ? xlm.trim() : null;
  const initial = asked ?? (((price ?? tank.maxReward) + 9_999_999n) / 10_000_000n).toString();
  const label = getLabelRecords().find((l) => l.contractId === tank.target);

  return (
    <div className={styles.narrow}>
      <h1 className={styles.title}>Help keep {label?.name ?? "this contract"} running</h1>
      <p className={styles.lead}>
        <Link className={styles.link} href={`/rent/${tank.id}`}>
          {shortId(tank.target)}
        </Link>{" "}
        is a program on the Stellar network. Like a website, it goes offline when nobody pays for
        its hosting.
      </p>
      {health && <HealthPanel health={health} />}
      <div className={styles.sections}>
        <section className={styles.section}>
          <h2 className={styles.heading}>
            {price === null
              ? "Choose an amount"
              : `About ${formatXlm(price)} XLM keeps it running for ${days} more days`}
          </h2>
          <p className={styles.note} style={{ marginBottom: 20 }}>
            {tank.paused
              ? "Its code changed recently, so payments wait here until its funders approve the new code. "
              : ""}
            Your payment can only be spent on this contract&apos;s rent. It cannot be refunded. You
            get a receipt straight after.
          </p>
          <PayPanel tank={tank.id} initial={initial} cards={cardPaymentsEnabled()} />
        </section>
      </div>
    </div>
  );
}
