import "server-only";

import { clientIp } from "@/lib/demo-limits";
import { RentError } from "@/lib/rent";

const WINDOW_MS = 60_000;
/** Enough to poll for a card payment every few seconds while using the page. */
const MAX_PER_WINDOW = 60;
const MAX_TRACKED = 10_000;
const windows = new Map<string, { startedAt: number; count: number }>();

/**
 * Per-instance request ceiling. Best effort on purpose: these routes only read
 * the chain or relay a transaction its owner already signed, so an outage of
 * the shared limiter must not stop somebody saving a contract from expiring.
 */
function overLimit(ip: string): boolean {
  const now = Date.now();
  const current = windows.get(ip);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    if (windows.size >= MAX_TRACKED) windows.clear();
    windows.set(ip, { startedAt: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > MAX_PER_WINDOW;
}

/** Runs a rent route, turning failures into messages people can act on. */
export async function rentRoute(req: Request, run: () => Promise<unknown>): Promise<Response> {
  if (overLimit(clientIp(req))) {
    return Response.json({ message: "Too many requests. Wait a minute." }, { status: 429 });
  }
  try {
    return Response.json(await run(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof RentError) {
      return Response.json({ message: error.message }, { status: error.status });
    }
    console.error("[rent]", error);
    return Response.json(
      { message: "Could not reach the network. Try again shortly." },
      { status: 502 },
    );
  }
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    /* handled below */
  }
  throw new RentError("Expected a JSON object.");
}
