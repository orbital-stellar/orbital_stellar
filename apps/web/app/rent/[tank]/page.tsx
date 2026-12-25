import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import HealthPanel from "@/components/rent/HealthPanel";
import { RenewButton, SavingsForms, SponsorLink, TollForm } from "@/components/rent/actions";
import styles from "@/components/rent/rent.module.css";
import { entryPrices, getHealth, getTank, getTankEvents } from "@/lib/rent";
import { monthlyPrice, priceFor, renewalsCovered } from "@/lib/rentPlan";
import {
  LEDGERS_PER_DAY,
  RECEIPT_TITLES,
  RENT_CONTRACTS,
  TANK_NETWORK,
  dateOfLedger,
  explorerUrl,
  formatXlm,
  shortId,
} from "@/lib/rentShared";
import { getLabelRecords } from "@/lib/registryData";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Rent tank - Orbital" };

export default async function TankPage({ params }: { params: Promise<{ tank: string }> }) {
  const { tank: raw } = await params;
  if (!/^\d{1,9}$/.test(raw)) notFound();
  const tank = await getTank(Number(raw)).catch(() => null);
  if (!tank) notFound();
  const [health, events] = await Promise.all([
    getHealth(TANK_NETWORK, tank.target).catch(() => null),
    getTankEvents(tank.id).catch(() => null),
  ]);
  const prices = health ? await entryPrices(TANK_NETWORK, health).catch(() => null) : null;
  const monthly = prices && monthlyPrice(prices);

  const days = Math.round(tank.period / LEDGERS_PER_DAY);
  const price = monthly === null ? null : priceFor(monthly, days);
  const covered = monthly === null ? null : renewalsCovered(tank, monthly);
  // Suggested amounts round up: a little short means no renewal at all.
  const suggested = (((price ?? tank.maxReward) + 9_999_999n) / 10_000_000n).toString();
  const due = health !== null && health.ledger >= tank.dueAt;
  const label = getLabelRecords().find((l) => l.contractId === tank.target);
  const facts: [string, string][] = [
    ["Each renewal", `${days} days`],
    ["Costs about", price === null ? "Not priced right now" : `${formatXlm(price)} XLM`],
    ["Never more than", `${formatXlm(tank.maxReward)} XLM`],
    ["Fees and payments", `${formatXlm(tank.usage)} XLM`],
    ["Refundable contributions", `${formatXlm(tank.balance)} XLM`],
    [
      "Owner's savings, shared by their tanks",
      tank.autopay > 0n ? `${formatXlm(tank.ownerSavings)} XLM` : "Not used for this tank",
    ],
  ];
  if (covered !== null) {
    facts.push(["Paid ahead", covered === 1 ? "1 renewal" : `${covered} renewals`]);
  }

  return (
    <div className={styles.inner}>
      <h1 className={styles.title}>{label?.name ?? "Rent tank"}</h1>
      <p className={`${styles.mono} ${styles.lead}`}>
        <a className={styles.link} href={explorerUrl(TANK_NETWORK, "contract", tank.target)}>
          {tank.target}
        </a>
      </p>
      {tank.paused && (
        <p className={styles.error} role="alert">
          The contract&apos;s code changed, so this tank has stopped paying until the people who
          fund it approve the new code.
        </p>
      )}

      <div className={styles.split}>
        <div>{health ? <HealthPanel health={health} /> : <p>Could not read this contract.</p>}</div>
        <dl>
          {facts.map(([name, value]) => (
            <div key={name} className={styles.row}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className={styles.sections}>
        <section className={`${styles.section} ${styles.option}`}>
          <div>
            <h2 className={styles.heading}>Ask a sponsor</h2>
            <p className={styles.note}>
              Send this link to anyone. They see what the contract needs and pay without an account
              here.
            </p>
          </div>
          <SponsorLink tank={tank.id} suggested={suggested} />
        </section>

        <section className={`${styles.section} ${styles.option}`}>
          <div>
            <h2 className={styles.heading}>Pay from savings</h2>
            <p className={styles.note}>
              Put money aside once and it covers renewals of every tank you own. It is spent last,
              only on renewals, and you can take it back whenever you like.
            </p>
          </div>
          <div>
            <SavingsForms
              tank={tank.id}
              owner={tank.owner}
              autopay={tank.autopay.toString()}
              suggested={tank.maxReward.toString()}
            />
          </div>
        </section>

        <section className={`${styles.section} ${styles.option}`}>
          <div>
            <h2 className={styles.heading}>Charge your users</h2>
            <p className={styles.note}>
              Collect a small fee on each call. Send calls through the toll gate and your contract
              needs no changes; calls made to it directly stay free.
              {price !== null && tank.toll > 0n && (
                <> At this fee, {String(price / tank.toll + 1n)} calls pay for a renewal.</>
              )}
            </p>
          </div>
          <div>
            <TollForm tank={tank.id} owner={tank.owner} toll={tank.toll.toString()} />
            <pre className={styles.code}>
              <code>{`stellar contract invoke --network ${TANK_NETWORK} \\
  --id ${RENT_CONTRACTS[TANK_NETWORK]?.tollGate} \\
  --source <user> -- call --user <user> \\
  --tank ${tank.id} --max_toll ${tank.toll} \\
  --function <name> --args '[]'`}</code>
            </pre>
          </div>
        </section>

        <section className={`${styles.section} ${styles.option}`}>
          <div>
            <h2 className={styles.heading}>Renew it yourself</h2>
            <p className={styles.note}>
              Anyone can.{" "}
              {due
                ? `The tank repays ${formatXlm(tank.reward)} XLM right now, and the offer rises as expiry gets closer.`
                : `The tank next pays around ${health ? dateOfLedger(tank.dueAt, health.ledger) : "its due date"}.`}{" "}
              <Link
                className={styles.link}
                href={`/rent?contract=${tank.target}&network=${TANK_NETWORK}`}
              >
                Add time from your own wallet
              </Link>{" "}
              whenever you like.
            </p>
          </div>
          {due && !tank.paused && <RenewButton tank={tank.id} />}
        </section>

        <section className={styles.section}>
          <h2 className={styles.heading}>Receipts from the last week</h2>
          {events === null ? (
            <p className={styles.note}>Could not read receipts right now.</p>
          ) : events.length === 0 ? (
            <p className={styles.note}>Nothing yet. Payments and renewals show up here.</p>
          ) : (
            <ul className={styles.rows}>
              {events.map((e) => (
                <li key={`${e.hash}-${e.kind}`}>
                  <Link className={styles.row} href={`/rent/receipt/${e.hash}`}>
                    <span>
                      {RECEIPT_TITLES[e.kind]}{" "}
                      <span className={styles.note}>
                        {e.account ? `by ${shortId(e.account)}` : ""}
                      </span>
                    </span>
                    <span>
                      {e.amount ? `${formatXlm(e.amount)} XLM` : ""}{" "}
                      <span className={styles.note}>{e.at.slice(0, 10)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
