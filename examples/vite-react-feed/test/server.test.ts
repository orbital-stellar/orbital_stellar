// @vitest-environment node
import type { AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFeedServer } from "../server/app.js";

const address = Keypair.random().publicKey();
let close: () => void = () => {};
afterEach(() => close());

async function start() {
  let emit: (event: unknown) => void = () => {};
  const engine = {
    subscribe: vi.fn(() => ({
      on: (_: "*", handler: (event: unknown) => void) => (emit = handler),
      removeListener: vi.fn(),
    })),
    unsubscribe: vi.fn(),
  };
  const server = createFeedServer(engine);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  close = () => {
    server.closeAllConnections();
    server.close();
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/events/`;
  return { url, engine, emit: (event: unknown) => emit(event) };
}

describe("GET /events/:address", () => {
  it("rejects an invalid address with 400 JSON", async () => {
    const { url, engine } = await start();
    const res = await fetch(`${url}nope`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid Stellar address" });
    expect(engine.subscribe).not.toHaveBeenCalled();
  });

  it("streams events and unsubscribes on disconnect", async () => {
    const { url, engine, emit } = await start();
    const abort = new AbortController();
    const res = await fetch(`${url}${address}`, { signal: abort.signal });
    expect(res.headers.get("content-type")).toBe("text/event-stream");

    const reader = res.body!.getReader();
    await reader.read();
    emit({ type: "payment.received" });
    const chunk = new TextDecoder().decode((await reader.read()).value);
    expect(chunk).toBe('data: {"type":"payment.received"}\n\n');

    abort.abort();
    await vi.waitFor(() => expect(engine.unsubscribe).toHaveBeenCalledWith(address));
  });
});
