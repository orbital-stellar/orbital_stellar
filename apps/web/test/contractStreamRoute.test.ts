import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";

const { acquireStream, subscribeContract, unsubscribeContract } = vi.hoisted(() => ({
  acquireStream: vi.fn(),
  subscribeContract: vi.fn(),
  unsubscribeContract: vi.fn(),
}));

vi.mock("@/lib/demo-limits", () => ({
  DEMO_LIMITS: {
    streamDurationMs: 25_000,
    upgradeUrl: "https://orbital.example.com/cloud",
  },
  acquireStream,
  clientIp: () => "203.0.113.10",
}));

vi.mock("@/lib/engine", () => ({
  getEngine: () => ({
    subscribeContract,
    unsubscribeContract,
  }),
}));

import { GET } from "@/app/api/contracts/[contractId]/route";

const VALID_CONTRACT = "CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM";

function callRoute(contractId: string, signal?: AbortSignal) {
  const req = new Request(`http://localhost/api/contracts/${contractId}`, { signal });
  return GET(req, { params: Promise.resolve({ contractId }) });
}

describe("/api/contracts/[contractId] SSE stream route (#1539)", () => {
  let watcher: EventEmitter;
  let release: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    watcher = new EventEmitter();
    release = vi.fn().mockResolvedValue(undefined);
    acquireStream.mockReset().mockResolvedValue({ ok: true, release });
    subscribeContract.mockReset().mockReturnValue(watcher);
    unsubscribeContract.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 400 invalid_contract_id for a G-address or garbage without calling acquireStream", async () => {
    for (const bad of [Keypair.random().publicKey(), "not-a-contract"]) {
      const res = await callRoute(bad);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("invalid_contract_id");
    }
    expect(acquireStream).not.toHaveBeenCalled();
    expect(subscribeContract).not.toHaveBeenCalled();
  });

  it("returns 429 and 503 from acquireStream without subscribing the engine", async () => {
    for (const status of [429, 503] as const) {
      acquireStream.mockResolvedValueOnce({
        ok: false,
        status,
        body: { error: `limit_${status}` },
      });

      const res = await callRoute(VALID_CONTRACT);
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: `limit_${status}` });
    }
    expect(subscribeContract).not.toHaveBeenCalled();
  });

  it("streams SSE events as data frames and subscribes with contract:<id>", async () => {
    const controller = new AbortController();
    const res = await callRoute(VALID_CONTRACT, controller.signal);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/event-stream");
    expect(subscribeContract).toHaveBeenCalledWith(`contract:${VALID_CONTRACT}`, {
      filters: [{ contractIds: [VALID_CONTRACT] }],
    });

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    const sampleEvent = { type: "contract.emitted", contractId: VALID_CONTRACT };
    watcher.emit("*", sampleEvent);

    const { value, done } = await reader.read();
    expect(done).toBe(false);
    expect(decoder.decode(value)).toBe(`data: ${JSON.stringify(sampleEvent)}\n\n`);

    controller.abort();
  });

  it("sends a : heartbeat frame after 10s", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const res = await callRoute(VALID_CONTRACT, controller.signal);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    await vi.advanceTimersByTimeAsync(10_000);
    const { value } = await reader.read();
    expect(decoder.decode(value)).toBe(": heartbeat\n\n");

    controller.abort();
  });

  it("emits event: session_expired after streamDurationMs, closes, and cleans up once", async () => {
    vi.useFakeTimers();
    const res = await callRoute(VALID_CONTRACT);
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
    expect(unsubscribeContract).toHaveBeenCalledTimes(1);
    expect(unsubscribeContract).toHaveBeenCalledWith(`contract:${VALID_CONTRACT}`);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("cleans up exactly once on client abort even if session timer would have fired later", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const res = await callRoute(VALID_CONTRACT, controller.signal);
    const reader = res.body!.getReader();

    controller.abort();
    await vi.advanceTimersByTimeAsync(30_000);

    const { done } = await reader.read();
    expect(done).toBe(true);
    expect(unsubscribeContract).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
