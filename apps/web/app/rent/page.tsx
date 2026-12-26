import type { Metadata } from "next";
import Link from "next/link";
import HealthPanel from "@/components/rent/HealthPanel";
import { ExtendForm, OpenTank } from "@/components/rent/actions";
import styles from "@/components/rent/rent.module.css";
import {
  RentError,
  countExtensions,
  entryPrices,
  getExtensions,
  getHealth,
  listTanks,
  type Tank,
} from "@/lib/rent";
import { extensionTarget, monthlyPrice, priceFor } from "@/lib/rentPlan";
import {
  LEDGERS_PER_DAY,
  RENT_EXTENDERS,
  TANK_NETWORK,
  VERIFY_URL,
  describeDays,
  explorerUrl,
  formatXlm,
  receiptPath,
  shortId,
  type RentNetwork,
} from "@/lib/rentShared";
import { getLabelRecords } from "@/lib/registryData";

export const metadata: Metadata = {
  title: "Rent - Orbital",
  description:
    "See how long a Stellar contract has left, what more time costs, and choose who pays for it.",
};

type Search = Promise<{ contract?: string | string[]; network?: string | string[] }>;

const EXAMPLE = "CDJGK3KJMLQK6EVGOMIOQT35IFT2BTDVWC4ICEAXR7WBFTDGOP7FGXCV";

/** Real money counts once Orbital's contract is on mainnet. */
const EXTENSIONS_SHOWN: RentNetwork = RENT_EXTENDERS.mainnet ? "mainnet" : "testnet";

function TankRows({ tanks, name }: { tanks: Tank[]; name: (tank: Tank) => string }) {
  return (
    <ul className={styles.rows}>
      {tanks.map((t) => (
        <li key={t.id}>
          <Link className={styles.row} href={`/rent/${t.id}`}>
            <span className={styles.mono}>{name(t)}</span>
            <span className={styles.note}>
              {Math.round(t.period / LEDGERS_PER_DAY)} days at a time, renewed {t.renewals}{" "}
              {t.renewals === 1 ? "time" : "times"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function Result({ contract, network }: { contract: string; network: RentNetwork }) {
  let health;
  try {
    health = await getHealth(network, contract);
  } catch (error) {
    if (!(error instanceof RentError)) throw error;
    return <p className={styles.error}>{error.message}</p>;
  }
  if (!health) {
    const other = network === "mainnet" ? "testnet" : "mainnet";
    return (
      <p className={styles.error}>
        There is no contract with this ID on {network}.{" "}
        <Link className={styles.link} href={`/rent?contract=${contract}&network=${other}`}>
          Look on {other}
        </Link>
      </p>
    );
  }
  const [prices, extensions, tanks] = await Promise.all([
    entryPrices(network, health).catch(() => null),
    getExtensions(network, contract).catch(() => null),
    network === TANK_NETWORK
      ? listTanks()
          .then((all) => all.filter((t) => t.target === contract))
          .catch(() => null)
      : [],
  ]);
  const monthly = prices && monthlyPrice(prices);
  const canExtend =
    prices !== null &&
    extensionTarget(
      prices.map((p) => p.left),
      1,
    ) !== null;
  const extender = RENT_EXTENDERS[network];
  const label = getLabelRecords().find((l) => l.contractId === contract);

  return (
    <>
      <div className={styles.split}>
        <div>
          <h2 className={styles.heading}>{label?.name ?? shortId(contract)}</h2>
          <HealthPanel health={health} />
        </div>
        <div>
          <h2 className={styles.heading}>What more time costs</h2>
          {monthly === null ? (
            <p className={styles.note}>
              {health.status === "expired"
                ? "An expired contract has to be restored before it can be priced."
                : "This contract is paid up nearly as far ahead as the network allows, or the price could not be read."}
            </p>
          ) : (
            <dl>
              {[30, 90, 180].map((days) => (
                <div key={days} className={styles.row}>
                  <dt>{days} days</dt>
                  <dd>{formatXlm(priceFor(monthly, days))} XLM</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>

      <div className={styles.sections}>
        {prices && canExtend && (
          <section className={`${styles.section} ${styles.option}`}>
            <div>
              <h2 className={styles.heading}>Extend it now</h2>
              <p className={styles.note}>
                Add time whenever you like, up to 180 days ahead. Anyone can pay, not only the
                owner, and the money goes straight to the network.
              </p>
              {extender && (
                <p className={styles.note}>
                  Orbital&apos;s contract makes the extension and{" "}
                  <a className={styles.link} href={explorerUrl(network, "contract", extender)}>
                    records it publicly
                  </a>
                  , so anyone can check it went through Orbital.
                </p>
              )}
              {tanks && tanks.length > 0 && (
                <p className={styles.note}>
                  This contract has a rent tank. The tank keeps to its own schedule, so it may pay
                  for a renewal before the time you add runs out.
                </p>
              )}
            </div>
            <ExtendForm contract={contract} network={network} entries={prices} />
          </section>
        )}
        {extender && (
          <section className={styles.section}>
            <h2 className={styles.heading}>Extensions through Orbital in the last week</h2>
            {extensions === null ? (
              <p className={styles.note}>Could not read extensions right now.</p>
            ) : extensions.length === 0 ? (
              <p className={styles.note}>None yet.</p>
            ) : (
              <ul className={styles.rows}>
                {extensions.map((e) => (
                  <li key={e.hash}>
                    <Link className={styles.row} href={receiptPath(e.hash, network)}>
                      <span>
                        {e.added === undefined ? "Extended" : `${describeDays(e.added)} added`}{" "}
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
            <p className={styles.note} style={{ marginTop: 12 }}>
              These can be checked without this site.{" "}
              <a className={styles.link} href={VERIFY_URL}>
                Verify an extension yourself
              </a>
            </p>
          </section>
        )}
        {tanks === null && (
          <p className={styles.error}>Could not read this contract&apos;s rent tanks right now.</p>
        )}
        {tanks && tanks.length > 0 && (
          <section className={styles.section}>
            <h2 className={styles.heading}>Rent tanks for this contract</h2>
            <TankRows tanks={tanks} name={(t) => `Tank ${t.id}`} />
          </section>
        )}
        <section className={`${styles.section} ${styles.option}`}>
          <div>
            <h2 className={styles.heading}>Keep it alive automatically</h2>
            <p className={styles.note}>
              A rent tank holds money that can only be spent renewing this one contract. You, your
              users, or a sponsor can fill it.
            </p>
          </div>
          {network !== TANK_NETWORK ? (
            <p className={styles.note}>
              Tanks run on {TANK_NETWORK} for now, because the rent contract has not been audited.
              You can still extend this contract yourself above.
            </p>
          ) : monthly === null ? (
            <p className={styles.note}>A tank can be opened once this contract can be priced.</p>
          ) : (
            <OpenTank target={contract} monthly={monthly.toString()} />
          )}
        </section>
      </div>
    </>
  );
}

export default async function RentPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const contract = typeof params.contract === "string" ? params.contract.trim() : "";
  const network: RentNetwork = params.network === "mainnet" ? "mainnet" : "testnet";
  const [recent, extensions] = contract
    ? [null, null]
    : await Promise.all([
        listTanks().catch(() => null),
        countExtensions(EXTENSIONS_SHOWN).catch(() => null),
      ]);
  const extender = RENT_EXTENDERS[EXTENSIONS_SHOWN];

  return (
    <div className={styles.inner}>
      <h1 className={styles.title}>Don&apos;t let your contract expire</h1>
      <p className={styles.lead}>
        Stellar contracts pay rent, and they stop working when it runs out. See how long yours has
        left, add more whenever you want, or choose who pays from now on.
      </p>
      <form className={styles.search} action="/rent">
        <input
          className={styles.input}
          name="contract"
          aria-label="Contract ID"
          placeholder="Contract ID, starting with C"
          defaultValue={contract}
          autoComplete="off"
          spellCheck={false}
          required
        />
        <select
          className={styles.select}
          name="network"
          aria-label="Network"
          defaultValue={network}
        >
          <option value="testnet">Testnet</option>
          <option value="mainnet">Mainnet</option>
        </select>
        <button className={styles.button}>Check</button>
      </form>
      {contract ? (
        <Result contract={contract} network={network} />
      ) : (
        <>
          <p className={styles.note} style={{ marginTop: 12 }}>
            No contract at hand?{" "}
            <Link className={styles.link} href={`/rent?contract=${EXAMPLE}&network=testnet`}>
              Check our own registry
            </Link>
          </p>
          {extensions !== null && extensions > 0 && extender && (
            <p className={styles.note} style={{ marginTop: 12 }}>
              {extensions.toLocaleString("en-US")} {extensions === 1 ? "extension" : "extensions"}{" "}
              made through Orbital on {EXTENSIONS_SHOWN}.{" "}
              <a className={styles.link} href={explorerUrl(EXTENSIONS_SHOWN, "contract", extender)}>
                See them on stellar.expert
              </a>
            </p>
          )}
          {recent && recent.length > 0 && (
            <section className={styles.sections}>
              <h2 className={styles.heading}>Contracts kept alive here</h2>
              <TankRows tanks={recent.slice(0, 8)} name={(t) => shortId(t.target)} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
