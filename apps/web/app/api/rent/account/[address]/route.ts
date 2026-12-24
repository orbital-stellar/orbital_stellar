import { getBalance } from "@/lib/rent";
import { rentRoute } from "@/lib/rentHttp";

/** How much XLM an account holds, used to see a card payment arrive. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ address: string }> },
): Promise<Response> {
  const { address } = await params;
  return rentRoute(req, async () => ({ balance: (await getBalance(address)).toString() }));
}
