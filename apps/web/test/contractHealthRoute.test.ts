import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { acquireStream, watchContract } = vi.hoisted(() => ({
  acquireStream: vi.fn(),
  watchContract: vi.fn(),
}));

vi.mock("@/lib/demo-limits", () => ({
  DEMO_LIMITS: { streamDurationMs: 25_000 },
  acquireStream,
  clientIp: () => "203.0.113.10",
}));
vi.mock("@/lib/contractMonitor", () => ({ watchContract }));

import { GET } from "@/app/api/contract_health/[contractId]/route";

const ID = "CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM";
const snapshot = { type: "contract.health", contractId: ID, status: "live" };

function call(contractId = ID, query = "", signal?: AbortSignal) {
  const req = new Request(`http://localhost/api/contract_health/${contractId}${query}`, { signal });
  return GET(req, { params: Promise.resolve({ contractId }) });
}

describe("/api/contract_health/[contractId]", () => {
  let watcher: EventEmitter;
  let monitor: { health: ReturnType<typeof vi.fn>; poll: ReturnType<typeof vi.fn> };
  let release: ReturnType<typeof vi.fn>;
  let releaseSlot: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    watcher = new EventEmitter();
    monitor = {
      health: vi.fn().mockReturnValue(snapshot),
      poll: vi.fn().mockResolvedValue(undefined),
    };
    release = vi.fn();
    releaseSlot = vi.fn().mockResolvedValue(undefined);
    acquireStream.mockReset().mockResolvedValue({ ok: true, release: releaseSlot });
    watchContract.mockReset().mockReturnValue({ monitor, watcher, release });
  });

  it("rejects a bad contract or network before taking a stream slot", async () => {
    expect((await call("nope")).status).toBe(400);
    expect((await call(ID, "?network=futurenet")).status).toBe(400);
    expect(acquireStream).not.toHaveBeenCalled();
  });

  it("passes the stream limit's own response through", async () => {
    acquireStream.mockResolvedValueOnce({ ok: false, status: 429, body: { error: "limit" } });
    expect((await call()).status).toBe(429);
    expect(watchContract).not.toHaveBeenCalled();
  });

  it("sends the snapshot, then each event followed by a fresh snapshot", async () => {
    const client = new AbortController();
    const res = await call(ID, "?network=testnet", client.signal);
    expect(watchContract).toHaveBeenCalledWith("testnet", ID);
    expect(res.headers.get("Content-Type")).toBe("text/event-stream");

    const reader = res.body!.getReader();
    const next = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await next()).toBe(`data: ${JSON.stringify(snapshot)}\n\n`);

    const upgrade = { type: "contract.upgraded", contractId: ID };
    watcher.emit("*", upgrade);
    expect(await next()).toBe(`data: ${JSON.stringify(upgrade)}\n\n`);
    expect(await next()).toBe(`data: ${JSON.stringify(snapshot)}\n\n`);

    client.abort();
    expect((await reader.read()).done).toBe(true);
    expect(watcher.listenerCount("*")).toBe(0);
    expect(release).toHaveBeenCalledTimes(1);
    expect(releaseSlot).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["404 for a contract that does not exist", () => monitor.health.mockReturnValue(undefined), 404],
    [
      "502 when the network cannot be read",
      () => {
        monitor.health.mockReturnValue(undefined);
        monitor.poll.mockRejectedValue(new Error("rpc down"));
      },
      502,
    ],
  ])("returns %s and frees the slot", async (_name, arrange, status) => {
    arrange();
    expect((await call()).status).toBe(status);
    expect(release).toHaveBeenCalledTimes(1);
    expect(releaseSlot).toHaveBeenCalledTimes(1);
  });
});
