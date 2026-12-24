import { StrKey } from "@stellar/stellar-sdk";
import { RentError, getTank } from "@/lib/rent";
import { cardCheckoutUrl } from "@/lib/rentCard";
import { readBody, rentRoute } from "@/lib/rentHttp";
import { CARD_MIN_XLM } from "@/lib/rentShared";

const MAX_XLM = 100_000;

/** A card checkout that delivers XLM to the sponsor's one-time account. */
export async function POST(req: Request): Promise<Response> {
  return rentRoute(req, async () => {
    const { account, tank, xlm } = await readBody(req);
    if (typeof account !== "string" || !StrKey.isValidEd25519PublicKey(account)) {
      throw new RentError("That is not a Stellar account.");
    }
    if (typeof xlm !== "number" || !(xlm > 0 && xlm <= MAX_XLM)) {
      throw new RentError("Enter an amount in XLM.");
    }
    if (xlm < CARD_MIN_XLM) {
      throw new RentError(`Card payments start at ${CARD_MIN_XLM} XLM. Raise the amount above.`);
    }
    // Never take card money for a tank that does not exist.
    const { id } = await getTank(Number(tank));
    const url = cardCheckoutUrl(account, xlm, new URL(`/rent/${id}/pay`, req.url).href);
    if (!url) throw new RentError("Card payments are not switched on here.", 503);
    return { url };
  });
}
