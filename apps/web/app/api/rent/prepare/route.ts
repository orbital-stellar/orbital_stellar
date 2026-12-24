import { prepare } from "@/lib/rent";
import { readBody, rentRoute } from "@/lib/rentHttp";
import type { RentAction } from "@/lib/rentShared";

/** Builds an unsigned rent transaction for the caller's own wallet to sign. */
export async function POST(req: Request): Promise<Response> {
  return rentRoute(req, async () => {
    const { source, ...action } = await readBody(req);
    return { xdr: await prepare(String(source), action as unknown as RentAction) };
  });
}
