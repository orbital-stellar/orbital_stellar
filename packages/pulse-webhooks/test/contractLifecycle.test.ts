import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractMonitor } from "@orbital-stellar/pulse-core";
import type { ContractUpgradedEvent } from "@orbital-stellar/pulse-core";

vi.mock("dns/promises", () => ({
  lookup: vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]),
}));

import { verifyWebhook, WebhookDelivery } from "../src/index.js";

const SECRET = "top-secret";

const upgraded = {
  type: "contract.upgraded",
  contractId: "CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM",
  previousWasmHash: "aa",
  wasmHash: "bb",
  impact: "breaking",
  changes: [
    {
      path: "functions.deposit",
      kind: "removed",
      impact: "breaking",
      detail: "function deposit was removed",
    },
  ],
  ledger: 100,
  timestamp: "2026-12-24T00:00:00.000Z",
  raw: { source: "ledger_entries" },
} as unknown as ContractUpgradedEvent;

describe("contract lifecycle webhooks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("signs and delivers what a ContractMonitor reports", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    const monitor = new ContractMonitor({ rpcUrl: "https://rpc.example.com" });
    new WebhookDelivery(monitor.all, { url: "https://hooks.example.com/stellar", secret: SECRET });

    monitor.all.emit("*", upgraded);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const { body, headers } = fetchMock.mock.calls[0]![1] as {
      body: string;
      headers: Record<string, string>;
    };
    const verified = verifyWebhook(
      body,
      headers["x-orbital-signature"]!,
      SECRET,
      headers["x-orbital-timestamp"]!,
    );
    expect(verified).toMatchObject({
      type: "contract.upgraded",
      impact: "breaking",
      changes: [{ detail: "function deposit was removed" }],
    });
    monitor.stop();
  });
});
