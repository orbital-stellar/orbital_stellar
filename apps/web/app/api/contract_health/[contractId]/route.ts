import { isContractAddress, type Network } from "@orbital-stellar/pulse-core";
import { watchContract } from "@/lib/contractMonitor";
import { DEMO_LIMITS, acquireStream, clientIp } from "@/lib/demo-limits";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SNAPSHOT_INTERVAL_MS = 10_000;

function parseNetwork(value: string | null): Network | null {
  if (value === null || value === "mainnet") return "mainnet";
  return value === "testnet" ? "testnet" : null;
}

/** Live upgrade and expiry status of one contract, for `useContractHealth`. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ contractId: string }> },
): Promise<Response> {
  const { contractId } = await params;
  if (!isContractAddress(contractId)) {
    return Response.json(
      { error: "invalid_contract_id", message: "Not a valid Soroban contract address" },
      { status: 400 },
    );
  }
  const network = parseNetwork(new URL(req.url).searchParams.get("network"));
  if (!network) {
    return Response.json(
      { error: "invalid_network", message: "network must be mainnet or testnet" },
      { status: 400 },
    );
  }

  const slot = await acquireStream(clientIp(req));
  if (!slot.ok) return Response.json(slot.body, { status: slot.status });

  const { monitor, watcher, release } = watchContract(network, contractId);
  const cleanUp = (): void => {
    release();
    void slot.release();
  };

  try {
    // A poll already under way may have started before this contract was added.
    if (!monitor.health(contractId)) await monitor.poll();
    if (!monitor.health(contractId)) await monitor.poll();
  } catch {
    cleanUp();
    return Response.json(
      { error: "rpc_unavailable", message: `Could not read ${network}. Try again shortly.` },
      { status: 502 },
    );
  }
  if (!monitor.health(contractId)) {
    cleanUp();
    return Response.json(
      { error: "contract_not_found", message: `No such contract on ${network}` },
      { status: 404 },
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const close = (): void => {
        if (closed) return;
        closed = true;
        clearInterval(snapshots);
        clearTimeout(session);
        watcher.removeListener("*", onEvent);
        cleanUp();
        try {
          controller.close();
        } catch {
          /* already closed by the client */
        }
      };
      const send = (frame: unknown): void => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
        } catch {
          close();
        }
      };
      const onEvent = (event: unknown): void => {
        send(event);
        send(monitor.health(contractId));
      };

      const snapshots = setInterval(() => send(monitor.health(contractId)), SNAPSHOT_INTERVAL_MS);
      const session = setTimeout(close, DEMO_LIMITS.streamDurationMs);
      watcher.on("*", onEvent);
      req.signal.addEventListener("abort", close);
      send(monitor.health(contractId));
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
