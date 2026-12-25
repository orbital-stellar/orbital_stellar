import { RentError, parseNetwork, submit } from "@/lib/rent";
import { readBody, rentRoute } from "@/lib/rentHttp";
import { TANK_NETWORK } from "@/lib/rentShared";

export const maxDuration = 60;

/** Sends a signed rent transaction and waits for the network to confirm it. */
export async function POST(req: Request): Promise<Response> {
  return rentRoute(req, async () => {
    const { xdr, network } = await readBody(req);
    if (typeof xdr !== "string") throw new RentError("Missing the signed transaction.");
    return submit(xdr, network === undefined ? TANK_NETWORK : parseNetwork(network));
  });
}
