import { createServer, type Server } from "node:http";
import { StrKey } from "@stellar/stellar-sdk";

export type Feed = {
  subscribe: (address: string) => {
    on: (type: "*", handler: (event: unknown) => void) => unknown;
    removeListener: (type: "*", handler: (event: unknown) => void) => unknown;
  };
  unsubscribe: (address: string) => void;
};

/** Serves `GET /events/:address` as server-sent events. */
export function createFeedServer(engine: Feed, heartbeatMs = 15_000): Server {
  // The engine shares one watcher per address, so unsubscribe only when the
  // last client for that address has gone.
  const clients = new Map<string, number>();

  return createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const address = /^\/events\/([^/]+)$/.exec(path)?.[1];

    if (!address || !StrKey.isValidEd25519PublicKey(address)) {
      res.writeHead(address ? 400 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: address ? "Invalid Stellar address" : "Not found" }));
      return;
    }

    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(": connected\n\n");

    const watcher = engine.subscribe(address);
    clients.set(address, (clients.get(address) ?? 0) + 1);
    const send = (event: unknown) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    watcher.on("*", send);
    const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), heartbeatMs);

    req.on("close", () => {
      clearInterval(heartbeat);
      watcher.removeListener("*", send);
      const left = (clients.get(address) ?? 1) - 1;
      if (left > 0) clients.set(address, left);
      else {
        clients.delete(address);
        engine.unsubscribe(address);
      }
    });
  });
}
