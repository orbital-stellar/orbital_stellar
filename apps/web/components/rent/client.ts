"use client";

import {
  forgetCardAccount,
  rememberSent,
  savedCardAccount,
  signWithCardAccount,
  type CardAccount,
} from "@/components/rent/cardAccount";
import {
  CARD_OVERHEAD_STROOPS,
  NETWORK_PASSPHRASES,
  RENT_CONTRACTS,
  TANK_NETWORK,
  type RentAction,
  type RentNetwork,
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
export async function connectWallet(expected: RentNetwork = TANK_NETWORK): Promise<string> {
  const freighter = await import("@stellar/freighter-api");
  const { isConnected } = await freighter.isConnected();
  if (!isConnected) {
    throw new Error("Install the Freighter wallet (freighter.app), then try again.");
  }
  const access = await freighter.requestAccess();
  if (access.error || !access.address) throw new Error("The wallet did not share an account.");
  const network = await freighter.getNetworkDetails();
  if (network.networkPassphrase !== NETWORK_PASSPHRASES[expected]) {
    throw new Error(`Switch Freighter to ${expected}, then try again.`);
  }
  return access.address;
}

/** Builds an action, has the wallet sign it, and waits for confirmation. */
export async function runWithWallet(source: string, action: RentAction): Promise<Submitted> {
  const network = action.action === "extend" ? action.network : TANK_NETWORK;
  const { xdr } = await call<{ xdr: string }>("prepare", { source, ...action });
  const freighter = await import("@stellar/freighter-api");
  const signed = await freighter.signTransaction(xdr, {
    networkPassphrase: NETWORK_PASSPHRASES[network],
    address: source,
  });
  if (signed.error || !signed.signedTxXdr) throw new Error("Not signed, so nothing was paid.");
  return call<Submitted>("submit", { xdr: signed.signedTxXdr, network });
}

/** What is left for the tank after the costs of the one-time account. */
async function cardMoneyReady(account: CardAccount): Promise<bigint> {
  const { balance } = await call<{ balance: string }>(`account/${account.address}`);
  const spendable = BigInt(balance) - CARD_OVERHEAD_STROOPS;
  return spendable > 0n ? spendable : 0n;
}

/**
 * Takes a tank's card payment one step further: call it until it returns the
 * hash of the payment into the tank. Safe to call from a page that was closed
 * and reopened at any point, or from two tabs, without paying twice.
 */
export async function settleCardPayment(tank: number): Promise<string | null> {
  return navigator.locks.request(`rent-card-${tank}`, { ifAvailable: true }, async (lock) => {
    const account = lock && (await savedCardAccount(tank));
    if (!account) return null;
    const { sent } = account;
    let lost = false;
    if (sent) {
      const { status, networkTime } = await call<{
        status: "success" | "failed" | "unknown";
        networkTime: number;
      }>(`transaction/${sent.hash}`);
      if (status === "success") return sent.hash;
      if (status === "unknown" && networkTime <= sent.expiresAt) {
        return (await call<Submitted>("submit", { xdr: sent.xdr })).hash;
      }
      lost = status === "unknown";
    }
    const amount = await cardMoneyReady(account);
    if (amount > 0n) return (await forwardCardMoney(account, tank, amount)).hash;
    if (!sent || !lost) return null;
    // The money left, but too long ago for the network to still show how.
    await forgetCardAccount(tank);
    return sent.hash;
  });
}

/** Forwards everything that arrived to the tank. */
async function forwardCardMoney(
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
  const { Address, Transaction, scValToNative } = await import("@stellar/stellar-sdk");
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
  tx.addSignature(account.address, await signWithCardAccount(account, tx.hash()));
  const sent = {
    hash: Buffer.from(tx.hash()).toString("hex"),
    xdr: tx.toXDR(),
    expiresAt: Number(tx.timeBounds?.maxTime),
  };
  if (!(sent.expiresAt > 0)) throw new Error("Unexpected payment.");
  await rememberSent(tank, account, sent);
  return call<Submitted>("submit", { xdr: sent.xdr });
}
