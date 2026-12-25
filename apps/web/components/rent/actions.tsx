"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import styles from "@/components/rent/rent.module.css";
import {
  forgetCardAccount,
  openCardAccount,
  savedCardAccount,
  type CardAccount,
} from "@/components/rent/cardAccount";
import { call, connectWallet, runWithWallet, settleCardPayment } from "@/components/rent/client";
import { extensionPrice, extensionTarget, suggestedLimit, type EntryPrice } from "@/lib/rentPlan";
import {
  CARD_MIN_XLM,
  PERIOD_CHOICES_DAYS,
  dateOfLedger,
  describeDays,
  formatXlm,
  parseXlm,
  receiptPath,
  shortId,
  type RentAction,
  type RentNetwork,
} from "@/lib/rentShared";

type Work = () => Promise<void>;

/** Runs one thing at a time and keeps what to tell the person about it. */
function useTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (work: Work) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

function xlmToStroops(value: string, allowZero = false): string {
  const stroops = parseXlm(value);
  if (stroops === null || (stroops === 0n && !allowZero))
    throw new Error("Enter an amount in XLM.");
  return stroops.toString();
}

async function connectOwner(owner: string): Promise<string> {
  const account = await connectWallet();
  if (account !== owner) {
    throw new Error(`Only the tank's owner can do this. Switch to ${shortId(owner)}.`);
  }
  return account;
}

/** An amount, a button, and the wallet transaction they lead to. */
function AmountForm({
  label,
  button,
  initial,
  allowZero,
  owner,
  toAction,
  receipt,
  children,
}: {
  label: string;
  button: string;
  initial: string;
  allowZero?: boolean;
  /** Set when only this account may do it. */
  owner?: string;
  toAction: (stroops: string) => RentAction;
  /** Whether money moved, so there is a receipt to show. */
  receipt?: boolean;
  children?: ReactNode;
}) {
  const router = useRouter();
  const { busy, error, run } = useTask();
  const [value, setValue] = useState(initial);
  const [done, setDone] = useState(false);
  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        setDone(false);
        void run(async () => {
          const action = toAction(xlmToStroops(value, allowZero));
          const account = owner ? await connectOwner(owner) : await connectWallet();
          const { hash } = await runWithWallet(account, action);
          if (receipt) router.push(`/rent/receipt/${hash}`);
          else {
            setDone(true);
            router.refresh();
          }
        });
      }}
    >
      <label className={styles.field}>
        {label}
        <input
          className={styles.input}
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <button className={styles.button} disabled={busy}>
        {busy ? "Waiting for wallet" : button}
      </button>
      {children}
      {done && <p className={styles.message}>Saved.</p>}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** Adds time to any contract, at any moment, from the visitor's own wallet. */
export function ExtendForm({
  contract,
  network,
  entries,
}: {
  contract: string;
  network: RentNetwork;
  entries: EntryPrice[];
}) {
  const router = useRouter();
  const { busy, error, run } = useTask();
  const [value, setValue] = useState("30");
  const days = /^\d{1,3}$/.test(value.trim()) ? Number(value) : 0;
  const valid = days >= 1 && days <= 180;
  const target = valid
    ? extensionTarget(
        entries.map((e) => e.left),
        days,
      )
    : null;
  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const account = await connectWallet(network);
          const { hash } = await runWithWallet(account, {
            action: "extend",
            contract,
            days,
            network,
          });
          router.push(receiptPath(hash, network));
        });
      }}
    >
      <label className={styles.field}>
        Days to add
        <input
          className={styles.input}
          inputMode="numeric"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <button className={styles.button} disabled={busy || target === null}>
        {busy ? "Waiting for wallet" : "Extend now"}
      </button>
      <p className={styles.message} aria-live="polite">
        {target === null
          ? "Enter between 1 and 180 days."
          : `Costs up to ${formatXlm(extensionPrice(entries, target))} XLM on ${network}. It will then have ${describeDays(target)} left, until about ${dateOfLedger(target, 0)}.`}
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function OpenTank({ target, monthly }: { target: string; monthly: string }) {
  const router = useRouter();
  const { busy, error, run } = useTask();
  const [days, setDays] = useState(90);
  const limit = suggestedLimit(BigInt(monthly), days);
  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const account = await connectWallet();
          const { result } = await runWithWallet(account, {
            action: "open",
            target,
            periodDays: days,
            maxReward: limit.toString(),
          });
          router.push(`/rent/${result}`);
        });
      }}
    >
      <label className={styles.field}>
        Each renewal lasts
        <select
          className={styles.select}
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {PERIOD_CHOICES_DAYS.map((d) => (
            <option key={d} value={d}>
              {d} days
            </option>
          ))}
        </select>
      </label>
      <button className={styles.button} disabled={busy}>
        {busy ? "Waiting for wallet" : "Open a rent tank"}
      </button>
      <p className={styles.message}>
        A renewal will never cost more than {formatXlm(limit)} XLM. Opening costs only the network
        fee.
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function SavingsForms({
  tank,
  owner,
  autopay,
  suggested,
}: {
  tank: number;
  owner: string;
  autopay: string;
  suggested: string;
}) {
  return (
    <>
      <AmountForm
        label="Add to savings (XLM)"
        button="Save"
        initial={formatXlm(suggested, 0).replaceAll(",", "")}
        owner={owner}
        receipt
        toAction={(amount) => ({ action: "save", amount })}
      />
      <div style={{ height: 12 }} />
      <AmountForm
        label="Most to take per renewal (XLM, 0 turns it off)"
        button="Set"
        initial={formatXlm(autopay === "0" ? suggested : autopay).replaceAll(",", "")}
        allowZero
        owner={owner}
        toAction={(limit) => ({ action: "set_autopay", tank, limit })}
      />
      <div style={{ height: 12 }} />
      <AmountForm
        label="Take savings back (XLM)"
        button="Withdraw"
        initial=""
        owner={owner}
        receipt
        toAction={(amount) => ({ action: "withdraw", amount })}
      />
    </>
  );
}

export function TollForm({ tank, owner, toll }: { tank: number; owner: string; toll: string }) {
  return (
    <AmountForm
      label="Fee per call (XLM, 0 turns it off)"
      button="Set fee"
      initial={formatXlm(toll, 7).replaceAll(",", "")}
      allowZero
      owner={owner}
      toAction={(t) => ({ action: "set_toll", tank, toll: t })}
    />
  );
}

export function RenewButton({ tank }: { tank: number }) {
  const router = useRouter();
  const { busy, error, run } = useTask();
  return (
    <div className={styles.form}>
      <button
        className={styles.quiet}
        disabled={busy}
        onClick={() =>
          void run(async () => {
            const { hash } = await runWithWallet(await connectWallet(), { action: "renew", tank });
            router.push(`/rent/receipt/${hash}`);
          })
        }
      >
        {busy ? "Waiting for wallet" : "Renew now"}
      </button>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function SponsorLink({ tank, suggested }: { tank: number; suggested: string }) {
  const [xlm, setXlm] = useState(suggested);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const amount = parseXlm(xlm);
  const link = `${origin}/rent/${tank}/pay${amount ? `?xlm=${xlm.trim()}` : ""}`;
  return (
    <div className={styles.form}>
      <label className={styles.field}>
        Ask for (XLM)
        <input
          className={styles.input}
          inputMode="decimal"
          value={xlm}
          onChange={(e) => {
            setXlm(e.target.value);
            setCopied(false);
          }}
        />
      </label>
      <button
        className={styles.button}
        onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}
      >
        {copied ? "Copied" : "Copy link"}
      </button>
      <p className={`${styles.message} ${styles.mono}`}>{link}</p>
    </div>
  );
}

const CARD_POLL_MS = 5_000;

function CardPayment({ tank, xlm }: { tank: number; xlm: string }) {
  const router = useRouter();
  const { busy, error, run } = useTask();
  const [account, setAccount] = useState<CardAccount | null>(null);
  const [checkout, setCheckout] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    // No storage means no payment can be waiting either.
    void savedCardAccount(tank)
      .catch(() => null)
      .then((saved) => {
        if (!stopped) setAccount(saved);
      });
    return () => {
      stopped = true;
    };
  }, [tank]);

  useEffect(() => {
    if (!account) return;
    let stopped = false;
    const check = async (): Promise<void> => {
      try {
        const hash = await settleCardPayment(tank);
        if (stopped) return;
        setProblem(null);
        if (hash) router.push(`/rent/receipt/${hash}`);
      } catch (e) {
        if (!stopped) setProblem(e instanceof Error ? e.message : "Something went wrong.");
      }
    };
    void check();
    const timer = setInterval(() => void check(), CARD_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [account, tank, router]);

  return (
    <div className={styles.form}>
      {checkout ? (
        <a className={styles.button} href={checkout} target="_blank" rel="noopener noreferrer">
          Continue to MoonPay
        </a>
      ) : (
        <button
          className={styles.button}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const amount = Number(xlm);
              if (!(amount > 0)) throw new Error("Enter an amount in XLM.");
              const card = await openCardAccount(tank);
              const { url } = await call<{ url: string }>("card", {
                account: card.address,
                tank,
                xlm: amount,
              });
              setAccount(card);
              setCheckout(url);
            })
          }
        >
          {busy ? "One moment" : "Pay by card"}
        </button>
      )}
      <p className={styles.message}>
        {account
          ? "Waiting for your card payment. This page finishes on its own when it arrives. If you close it, come back in this same browser."
          : `Cards start at ${CARD_MIN_XLM} XLM. You buy about 2 XLM more than that to cover network costs, and MoonPay adds its own fee.`}
      </p>
      {(error ?? problem) && (
        <p className={styles.error} role="alert">
          {error ?? problem}
        </p>
      )}
    </div>
  );
}

export function PayPanel({
  tank,
  initial,
  cards,
}: {
  tank: number;
  initial: string;
  cards: boolean;
}) {
  const router = useRouter();
  const { busy, error, run } = useTask();
  const [xlm, setXlm] = useState(initial);
  return (
    <div>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const amount = xlmToStroops(xlm);
            const { hash } = await runWithWallet(await connectWallet(), {
              action: "pay",
              tank,
              amount,
            });
            router.push(`/rent/receipt/${hash}`);
          });
        }}
      >
        <label className={styles.field}>
          Amount (XLM)
          <input
            className={styles.input}
            inputMode="decimal"
            value={xlm}
            onChange={(e) => {
              setXlm(e.target.value);
            }}
          />
        </label>
        <button className={cards ? styles.quiet : styles.button} disabled={busy}>
          {busy ? "Waiting for wallet" : "Pay with a wallet"}
        </button>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </form>
      {cards && (
        <div style={{ marginTop: 12 }}>
          {/* A new amount needs a new checkout, not the old one's link. */}
          <CardPayment key={xlm} tank={tank} xlm={xlm} />
        </div>
      )}
    </div>
  );
}

/** Drops the one-time key, now that the receipt it was kept for is on screen. */
export function ForgetPaidCard({ tank, hash }: { tank: number; hash: string }) {
  useEffect(() => {
    void savedCardAccount(tank)
      .then((account) => (account?.sent?.hash === hash ? forgetCardAccount(tank) : undefined))
      .catch(() => undefined);
  }, [tank, hash]);
  return null;
}

export function PrintButton() {
  return (
    <button className={styles.button} onClick={() => window.print()}>
      Save as PDF
    </button>
  );
}
