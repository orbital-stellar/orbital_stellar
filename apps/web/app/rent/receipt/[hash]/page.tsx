import type { Metadata } from "next";
import Link from "next/link";
import { ForgetPaidCard, PrintButton } from "@/components/rent/actions";
import styles from "@/components/rent/rent.module.css";
import { getReceipt } from "@/lib/rent";
import {
  RECEIPT_TITLES,
  dateOfLedger,
  describeDays,
  explorerUrl,
  formatXlm,
  TANK_NETWORK,
  VERIFY_URL,
  type Receipt,
  type ReceiptLine,
} from "@/lib/rentShared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Rent receipt - Orbital",
  robots: { index: false },
};

const ACCOUNT_LABELS: Record<ReceiptLine["kind"], string> = {
  renewed: "Renewed by",
  extended: "Paid by",
  funded: "Paid by",
  paid: "Paid by",
  saved: "Paid by",
  withdrawn: "Paid to",
  refunded: "Paid to",
  opened: "Opened by",
  code_approved: "Approved by",
};

function detailsOf(line: ReceiptLine, receipt: Receipt): [string, string][] {
  const rows: [string, string][] = [];
  if (line.target) rows.push(["Contract", line.target]);
  if (line.liveUntil && line.renewedAt) {
    const until = dateOfLedger(line.liveUntil, line.renewedAt, Date.parse(receipt.paidAt));
    rows.push(["Runs until", `${until}, ${describeDays(line.liveUntil - line.renewedAt)} on`]);
  }
  if (line.added !== undefined) rows.push(["Time added", describeDays(line.added)]);
  if (line.sources) {
    const { usage, funders, savings } = line.sources;
    if (usage !== "0") rows.push(["From fees and payments", `${formatXlm(usage)} XLM`]);
    if (funders !== "0") rows.push(["From contributions", `${formatXlm(funders)} XLM`]);
    if (savings !== "0") rows.push(["From the owner's savings", `${formatXlm(savings)} XLM`]);
  }
  if (line.account) rows.push([ACCOUNT_LABELS[line.kind], line.account]);
  if (line.kind === "extended") rows.push(["Paid to", "The Stellar network, as rent"]);
  if (line.kind === "paid") rows.push(["Used for", "This contract's future rent only"]);
  if (line.kind === "saved") rows.push(["Used for", "Rent of the tanks this account owns"]);
  return rows;
}

export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ hash: string }>;
  searchParams: Promise<{ network?: string | string[] }>;
}) {
  const { hash } = await params;
  const network = (await searchParams).network === "mainnet" ? "mainnet" : TANK_NETWORK;
  const receipt = await getReceipt(hash, network).catch(() => null);
  const isHash = /^[0-9a-f]{64}$/.test(hash);

  if (!receipt) {
    return (
      <div className={styles.narrow}>
        <h1 className={styles.title}>Receipt not found</h1>
        <p className={styles.lead}>
          The network keeps full payment details for about seven days.
          {isHash && (
            <>
              {" "}
              An older payment can still be{" "}
              <a className={styles.link} href={explorerUrl(network, "tx", hash)}>
                looked up on stellar.expert
              </a>
              .
            </>
          )}
        </p>
      </div>
    );
  }

  const tank = receipt.lines.find((l) => l.tank !== undefined)?.tank;
  return (
    <div className={styles.narrow}>
      {tank !== undefined && <ForgetPaidCard tank={tank} hash={receipt.hash} />}
      <article className={styles.receipt}>
        <p className={styles.note}>
          {receipt.throughOrbital ? "Orbital rent receipt" : "Stellar rent payment"},{" "}
          {receipt.paidAt.slice(0, 16).replace("T", " ")} UTC
        </p>
        {receipt.lines.map((line, i) => (
          <section key={i} style={{ marginTop: 28 }}>
            <h1 className={styles.heading}>{RECEIPT_TITLES[line.kind]}</h1>
            {line.amount && <p className={styles.total}>{formatXlm(line.amount, 7)} XLM</p>}
            <dl>
              {detailsOf(line, receipt).map(([name, value]) => (
                <div key={name} className={styles.row}>
                  <dt>{name}</dt>
                  <dd className={value.length > 40 ? styles.mono : undefined}>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <dl>
          <div className={styles.row} style={{ borderTop: "1px solid #dedede" }}>
            <dt>Transaction, {receipt.network}</dt>
            <dd className={styles.mono}>
              <a className={styles.link} href={explorerUrl(receipt.network, "tx", receipt.hash)}>
                {receipt.hash}
              </a>
            </dd>
          </div>
        </dl>
        <p className={styles.note} style={{ marginTop: 20 }}>
          Network fees are separate and not included.
          {receipt.lines[0]?.kind === "extended" &&
            (receipt.throughOrbital
              ? " Made through Orbital: its contract recorded this extension in the same transaction."
              : " Paid with the network's own operation, which does not record the site or tool that was used.")}
        </p>
      </article>
      <div className={styles.actions}>
        <PrintButton />
        {receipt.throughOrbital && receipt.lines[0]?.kind === "extended" && (
          <a className={styles.quiet} href={VERIFY_URL}>
            Verify it yourself
          </a>
        )}
        {tank !== undefined && (
          <Link className={styles.quiet} href={`/rent/${tank}`}>
            View the rent tank
          </Link>
        )}
        {receipt.lines[0]?.kind === "extended" && (
          <Link
            className={styles.quiet}
            href={`/rent?contract=${receipt.lines[0].target}&network=${network}`}
          >
            View the contract
          </Link>
        )}
      </div>
      <p className={`${styles.note} ${styles.hidePrint}`} style={{ marginTop: 16 }}>
        Save a copy: this page works for about seven days, while the network keeps the details.
      </p>
    </div>
  );
}
