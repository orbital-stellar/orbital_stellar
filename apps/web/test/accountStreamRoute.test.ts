import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Account, Keypair, MuxedAccount } from "@stellar/stellar-sdk";

const { acquireStream, subscribe, unsubscribe } = vi.hoisted(() => ({
  acquireStream: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock("@/lib/demo-limits", () => ({
  DEMO_LIMITS: {
    streamDurationMs: 25_000,
    upgradeUrl: "https://orbital.example.com/cloud",
  },
  acquireStream,
  clientIp: () => "203.0.113.11",
}));

vi.mock("@/lib/engine", () => ({
  getEngine: () => ({
    subscribe,
    unsubscribe,
  }),
}));

import { GET } from "@/app/api/events/[address]/route";

const VALID_ADDRESS = Keypair.random().publicKey();
const CONTRACT_ADDRESS = "CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM";
const MUXED_ADDRESS = new MuxedAccount(new Account(VALID_ADDRESS, "1"), "42").accountId();

function callRoute(address: string, signal?: AbortSignal) {
  const req = new Request(`http://localhost/api/events/${address}`, { signal });
  return GET(req, { params: Promise.resolve({ address }) });
}

describe("/api/events/[address] SSE stream route (#1540)", () => {
  let watcher: EventEmitter;
  let release: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    watcher = new EventEmitter();
    release = vi.fn().mockResolvedValue(undefined);
    acquireStream.mockReset().mockResolvedValue({ ok: true, release });
    subscribe.mockReset().mockReturnValue(watcher);
    unsubscribe.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 400 invalid_address for C-address, muxed M-address, or garbage without taking a slot", async () => {
    for (const bad of [CONTRACT_ADDRESS, MUXED_ADDRESS, "garbage-addr"]) {
      const res = await callRoute(bad);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("invalid_address");
    }
    expect(acquireStream).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("returns 429 and 503 from acquireStream without subscribing", async () => {
    for (const status of [429, 503] as const) {
      acquireStream.mockResolvedValueOnce({
        ok: false,
        status,
        body: { error: `refused_${status}` },
      });

      const res = await callRoute(VALID_ADDRESS);
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: `refused_${status}` });
    }
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("sets SSE headers, frames events as data: <json>, and sends : heartbeat every 10s", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const res = await callRoute(VALID_ADDRESS, controller.signal);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/event-stream");
    expect(res.headers.get("Cache-Control")).toBe("no-cache, no-transform");
    expect(res.headers.get("X-Accel-Buffering")).toBe("no");
    expect(subscribe).toHaveBeenCalledWith(VALID_ADDRESS);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    const ev = { type: "payment.received", amount: "10.0" };
    watcher.emit("*", ev);
    const first = await reader.read();
    expect(decoder.decode(first.value)).toBe(`data: ${JSON.stringify(ev)}\n\n`);

    await vi.advanceTimersByTimeAsync(10_000);
    const hb = await reader.read();
    expect(decoder.decode(hb.value)).toBe(": heartbeat\n\n");

    controller.abort();
  });

  it("emits event: session_expired with upgradeUrl after streamDurationMs and closes", async () => {
    vi.useFakeTimers();
    const res = await callRoute(VALID_ADDRESS);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    await vi.advanceTimersByTimeAsync(25_000);

    let output = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      output += decoder.decode(value);
    }

    expect(output).toContain("event: session_expired\n");
    expect(output).toContain("https://orbital.example.com/cloud");
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledWith(VALID_ADDRESS);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("calls unsubscribe and release exactly once on client abort", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const res = await callRoute(VALID_ADDRESS, controller.signal);
    const reader = res.body!.getReader();

    controller.abort();
    await vi.advanceTimersByTimeAsync(30_000);

    const { done } = await reader.read();
    expect(done).toBe(true);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledWith(VALID_ADDRESS);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("closes and cleans up without throwing if enqueue throws (controller already closed)", async () => {
    const res = await callRoute(VALID_ADDRESS);
    // Cancel the reader so the underlying ReadableStream controller is closed
    await res.body!.cancel();

    // Emitting an event now triggers controller.enqueue() -> throws -> route catches & calls close()
    expect(() => watcher.emit("*", { type: "payment.sent" })).not.toThrow();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
