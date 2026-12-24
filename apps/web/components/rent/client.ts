"use client";

import {
  CARD_OVERHEAD_STROOPS,
  NETWORK_PASSPHRASES,
  RENT_CONTRACTS,
  TANK_NETWORK,
  type RentAction,
} from "@/lib/rentShared";

type Submitted = { hash: string; result: string | null };

export async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/rent/${path}`, {
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(json.message ?? "Something went wrong. Try again.");
  return json;
}

const PASSPHRASE = NETWORK_PASSPHRASES[TANK_NETWORK];

/** Asks Freighter for the account to use. */
export async function connectWallet(): Promise<string> {
  const freighter = await import("@stellar/freighter-api");
  const { isConnected } = await freighter.isConnected();
  if (!isConnected) {
    throw new Error("Install the Freighter wallet (freighter.app), then try again.");
  }
  const access = await freighter.requestAccess();
  if (access.error || !access.address) throw new Error("The wallet did not share an account.");
  const network = await freighter.getNetworkDetails();
  if (network.networkPassphrase !== PASSPHRASE) {
    throw new Error(`Switch Freighter to ${TANK_NETWORK}, then try again.`);
  }
  return access.address;
}

/** Builds an action, has the wallet sign it, and waits for confirmation. */
export async function runWithWallet(source: string, action: RentAction): Promise<Submitted> {
  const { xdr } = await call<{ xdr: string }>("prepare", { source, ...action });
  const freighter = await import("@stellar/freighter-api");
  const signed = await freighter.signTransaction(xdr, {
    networkPassphrase: PASSPHRASE,
    address: source,
  });
  if (signed.error || !signed.signedTxXdr) throw new Error("Not signed, so nothing was paid.");
  return call<Submitted>("submit", { xdr: signed.signedTxXdr });
}

/**
 * A one-time account that receives card money and pays it into one tank.
 *
 * Its key is made here and never leaves this browser, so nobody running this
 * site can touch the payment. It stays in local storage until the payment is
 * through: losing it in between would lose the money.
 */
export type CardAccount = { address: string; secret: string };

const storageKey = (tank: number): string => `orbital-rent-card:${TANK_NETWORK}:${tank}`;

export function savedCardAccount(tank: number): CardAccount | null {
  try {
    const raw = localStorage.getItem(storageKey(tank));
    return raw ? (JSON.parse(raw) as CardAccount) : null;
  } catch {
    return null;
  }
}

export async function openCardAccount(tank: number): Promise<CardAccount> {
  const saved = savedCardAccount(tank);
  if (saved) return saved;
  const { Keypair } = await import("@stellar/stellar-sdk");
  const pair = Keypair.random();
  const account = { address: pair.publicKey(), secret: pair.secret() };
  localStorage.setItem(storageKey(tank), JSON.stringify(account));
  // Refuse to take money this browser would forget how to spend.
  if (savedCardAccount(tank)?.address !== account.address) {
    throw new Error("This browser blocks storage, which card payments need. Try another browser.");
  }
  return account;
}

export function forgetCardAccount(tank: number): void {
  localStorage.removeItem(storageKey(tank));
}

/** What is left for the tank after the costs of the one-time account. */
export async function cardMoneyReady(account: CardAccount): Promise<bigint> {
  const { balance } = await call<{ balance: string }>(`account/${account.address}`);
  const spendable = BigInt(balance) - CARD_OVERHEAD_STROOPS;
  return spendable > 0n ? spendable : 0n;
}

/** Forwards everything that arrived to the tank. */
export async function forwardCardMoney(
  account: CardAccount,
  tank: number,
  amount: bigint,
): Promise<Submitted> {
  const { xdr } = await call<{ xdr: string }>("prepare", {
    source: account.address,
    action: "pay",
    tank,
    amount: amount.toString(),
  });
  const { Address, Keypair, Transaction, scValToNative } = await import("@stellar/stellar-sdk");
  const tx = new Transaction(xdr, PASSPHRASE);
  // Signed without a wallet showing it to anyone, so check it says what we asked.
  const [op, ...others] = tx.operations;
  if (op?.type !== "invokeHostFunction" || others.length > 0)
    throw new Error("Unexpected payment.");
  const invocation = op.func.invokeContract();
  const args = invocation.args().map((arg) => scValToNative(arg) as unknown);
  if (
    Address.fromScAddress(invocation.contractAddress()).toString() !==
      RENT_CONTRACTS[TANK_NETWORK]?.tanks ||
    invocation.functionName().toString() !== "pay" ||
    args[0] !== account.address ||
    args[1] !== BigInt(tank) ||
    args[2] !== amount
  ) {
    throw new Error("Unexpected payment.");
  }
  tx.sign(Keypair.fromSecret(account.secret));
  return call<Submitted>("submit", { xdr: tx.toXDR() });
}
