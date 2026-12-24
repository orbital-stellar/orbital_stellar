import "server-only";

import { createHmac } from "node:crypto";
import { TANK_NETWORK, cardPurchaseXlm, type RentNetwork } from "@/lib/rentShared";

type Keys = { publishable: string; secret: string };

/**
 * MoonPay keys, only if they belong to the network the tanks are on. A live
 * key on testnet would sell real XLM to a tank that cannot use it.
 */
function moonPayKeys(network: RentNetwork): Keys | null {
  const publishable = process.env.MOONPAY_PUBLISHABLE_KEY;
  const secret = process.env.MOONPAY_SECRET_KEY;
  const mode = network === "mainnet" ? "live" : "test";
  if (!publishable?.startsWith(`pk_${mode}_`) || !secret?.startsWith(`sk_${mode}_`)) return null;
  return { publishable, secret };
}

export function cardPaymentsEnabled(): boolean {
  return moonPayKeys(TANK_NETWORK) !== null;
}

/** MoonPay signs over the query string, "?" included, and wants it last. */
export function signMoonPayUrl(url: string, secret: string): string {
  const signature = createHmac("sha256", secret).update(new URL(url).search).digest("base64");
  return `${url}&signature=${encodeURIComponent(signature)}`;
}

/** A checkout whose XLM leaves `xlm` for the tank after costs, or `null` when cards are off. */
export function cardCheckoutUrl(account: string, xlm: number, returnTo: string): string | null {
  const keys = moonPayKeys(TANK_NETWORK);
  if (!keys) return null;
  const params = new URLSearchParams({
    apiKey: keys.publishable,
    currencyCode: "xlm",
    walletAddress: account,
    quoteCurrencyAmount: String(cardPurchaseXlm(xlm)),
  });
  // MoonPay refuses anything but https here.
  if (returnTo.startsWith("https://")) params.set("redirectURL", returnTo);
  return signMoonPayUrl(`https://buy.moonpay.com/?${params}`, keys.secret);
}
