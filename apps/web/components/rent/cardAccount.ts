"use client";

import { TANK_NETWORK } from "@/lib/rentShared";

/** The signed transaction that forwards the money. Sending it twice pays once. */
export type SentPayment = { hash: string; xdr: string; expiresAt: number };

/**
 * A one-time account that receives card money and pays it into one tank.
 *
 * The browser makes its key and never reveals it, so it cannot be copied out of
 * storage or sent anywhere. Code running on this page can still ask it to sign.
 * It stays in this browser until the receipt has been shown; losing it before
 * the money is forwarded would lose the money.
 */
export type CardAccount = {
  address: string;
  key: CryptoKey;
  /** Set before it is sent, and kept until its receipt has been shown. */
  sent?: SentPayment;
};

const DATABASE = "orbital-rent";
const STORE = "card-accounts";

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function store<T>(
  mode: IDBTransactionMode,
  use: (accounts: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
  const database = await result(opening);
  try {
    const transaction = database.transaction(STORE, mode);
    const committed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const value = await result(use(transaction.objectStore(STORE)));
    // A request can succeed and still be lost if its transaction does not commit.
    await committed;
    return value;
  } finally {
    database.close();
  }
}

const idOf = (tank: number): string => `${TANK_NETWORK}:${tank}`;

export async function savedCardAccount(tank: number): Promise<CardAccount | null> {
  return (await store<CardAccount | undefined>("readonly", (s) => s.get(idOf(tank)))) ?? null;
}

/** The account for a tank's card payment, making one if there is none. */
export async function openCardAccount(tank: number): Promise<CardAccount> {
  let saved: CardAccount | null;
  try {
    saved = await savedCardAccount(tank);
    if (saved) return saved;
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const publicKey = await crypto.subtle.exportKey("raw", pair.publicKey);
    const { StrKey } = await import("@stellar/stellar-sdk");
    const address = StrKey.encodeEd25519PublicKey(Buffer.from(publicKey));
    await store("readwrite", (s) => s.put({ address, key: pair.privateKey }, idOf(tank)));
    saved = await savedCardAccount(tank);
  } catch {
    saved = null;
  }
  // Never take money for an account this browser could not spend from later.
  if (!saved) {
    throw new Error(
      "This browser cannot keep a payment key safely. Update it, leave private browsing, or try another one.",
    );
  }
  return saved;
}

export async function rememberSent(
  tank: number,
  account: CardAccount,
  sent: SentPayment,
): Promise<void> {
  await store("readwrite", (s) => s.put({ ...account, sent }, idOf(tank)));
}

export async function forgetCardAccount(tank: number): Promise<void> {
  await store("readwrite", (s) => s.delete(idOf(tank)));
}

/** Signs a transaction hash, returning base64 as the Stellar SDK expects. */
export async function signWithCardAccount(account: CardAccount, hash: Uint8Array): Promise<string> {
  const signature = await crypto.subtle.sign("Ed25519", account.key, new Uint8Array(hash));
  return Buffer.from(signature).toString("base64");
}
