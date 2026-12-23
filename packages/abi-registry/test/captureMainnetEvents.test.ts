import { describe, expect, it, vi } from "vitest";
import { captureMainnetEvents } from "../scripts/capture-mainnet-events.js";

const VALID_CONTRACT = "CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM";

function toidCursor(ledger: number): string {
  return `${(BigInt(ledger) << 32n).toString().padStart(19, "0")}-0000000000`;
}

function rpcJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeRpcEvent(id: string, ledger: number) {
  return {
    id,
    ledger,
    ledgerClosedAt: "2026-12-12T03:01:17Z",
    txHash: "7d976f0ea12b731d7a83254e77e2b9660885c30a3d20ecdf4f1f584046b17999",
    contractId: VALID_CONTRACT,
    topic: ["AAAADwAAAARQT09M", "AAAADwAAAARzd2Fw"],
    value: "AAAAEQAAAAEAAAAA",
  };
}

describe("captureMainnetEvents (#1510)", () => {
  it("pages past an empty first page that has a cursor until tip is reached", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        rpcJson({
          jsonrpc: "2.0",
          id: 1,
          result: { latestLedger: 66_000_000, oldestLedger: 65_880_000 },
        }),
      )
      .mockResolvedValueOnce(
        rpcJson({
          jsonrpc: "2.0",
          id: 1,
          result: {
            events: [],
            cursor: toidCursor(65_950_000),
            latestLedger: 66_000_000,
            oldestLedger: 65_880_000,
          },
        }),
      )
      .mockResolvedValueOnce(
        rpcJson({
          jsonrpc: "2.0",
          id: 1,
          result: {
            events: [makeRpcEvent("ev-1", 65_960_000)],
            cursor: toidCursor(66_000_000),
            latestLedger: 66_000_000,
          },
        }),
      );

    const out = await captureMainnetEvents({
      contractId: VALID_CONTRACT,
      symbols: ["POOL"],
      fetchImpl: mockFetch,
      now: () => new Date("2026-12-17T00:00:00.000Z"),
    });

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(out.source).toEqual({
      rpcUrl: "https://mainnet.sorobanrpc.com",
      capturedAt: "2026-12-17T00:00:00.000Z",
      contractId: VALID_CONTRACT,
    });
    expect(out.events).toHaveLength(1);
    expect(out.events[0]?.id).toBe("ev-1");
  });

  it("stops immediately once --limit events are collected", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        rpcJson({
          jsonrpc: "2.0",
          id: 1,
          result: { latestLedger: 66_000_000, oldestLedger: 65_880_000 },
        }),
      )
      .mockResolvedValueOnce(
        rpcJson({
          jsonrpc: "2.0",
          id: 1,
          result: {
            events: [makeRpcEvent("ev-1", 65_900_000), makeRpcEvent("ev-2", 65_900_001)],
            cursor: toidCursor(65_910_000),
            latestLedger: 66_000_000,
          },
        }),
      );

    const out = await captureMainnetEvents({
      contractId: VALID_CONTRACT,
      limit: 2,
      fetchImpl: mockFetch,
    });

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(out.events.map((e) => e.id)).toEqual(["ev-1", "ev-2"]);
  });

  it("clamps the start ledger to the RPC's oldest retained ledger", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        rpcJson({
          jsonrpc: "2.0",
          id: 1,
          result: { latestLedger: 66_000_000, oldestLedger: 65_950_000 },
        }),
      )
      .mockResolvedValueOnce(
        rpcJson({ jsonrpc: "2.0", id: 1, result: { events: [], latestLedger: 66_000_000 } }),
      );

    await captureMainnetEvents({ contractId: VALID_CONTRACT, fetchImpl: mockFetch });

    const body = JSON.parse(String(mockFetch.mock.calls[1]?.[1]?.body));
    expect(body.params.startLedger).toBe(65_950_000);
  });

  it("surfaces RPC errors with their message", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        rpcJson({
          jsonrpc: "2.0",
          id: 1,
          result: { latestLedger: 66_000_000, oldestLedger: 65_880_000 },
        }),
      )
      .mockResolvedValueOnce(
        rpcJson({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32600, message: "startLedger must be within ledger range" },
        }),
      );

    await expect(
      captureMainnetEvents({ contractId: VALID_CONTRACT, fetchImpl: mockFetch }),
    ).rejects.toThrow("startLedger must be within ledger range");
  });

  it("rejects invalid contract IDs", async () => {
    await expect(
      captureMainnetEvents({ contractId: "NOT_A_CONTRACT", fetchImpl: vi.fn() }),
    ).rejects.toThrow("Invalid contract ID");
  });
});
