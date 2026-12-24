import { getTransactionStatus } from "@/lib/rent";
import { rentRoute } from "@/lib/rentHttp";

/** Whether a payment went through, for a page reopened after sending one. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ hash: string }> },
): Promise<Response> {
  const { hash } = await params;
  return rentRoute(req, () => getTransactionStatus(hash));
}
