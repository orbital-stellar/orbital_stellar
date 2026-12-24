import type { ContractHealth } from "@orbital-stellar/pulse-core";
import styles from "@/components/rent/rent.module.css";
import { MAX_LEDGERS, dateOfLedger, describeDays } from "@/lib/rentShared";

/** How long a contract has left. The earliest entry to expire decides. */
export default function HealthPanel({ health }: { health: ContractHealth }) {
  const entries = [health.instance, health.code, health.reference].filter((e) => e !== undefined);
  const left = Math.min(...entries.map((e) => e.ledgersRemaining));
  const until = Math.min(...entries.map((e) => e.liveUntilLedger));
  if (health.status === "expired") {
    return (
      <div>
        <p className={styles.big}>Expired</p>
        <p className={styles.note}>
          Calls to this contract fail until it is restored. Its data is archived, not lost.
        </p>
      </div>
    );
  }
  return (
    <div>
      <p className={styles.big}>{describeDays(left)}</p>
      <div className={`${styles.meter} ${health.status === "expiring" ? styles.soon : ""}`}>
        <span style={{ width: `${Math.max(1, Math.min(100, (left / MAX_LEDGERS) * 100))}%` }} />
      </div>
      <p className={styles.note}>
        Runs until about {dateOfLedger(until, health.ledger)}. The network allows 180 days at most.
      </p>
    </div>
  );
}
