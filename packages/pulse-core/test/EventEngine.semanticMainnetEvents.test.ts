/**
 * End-to-end proof that real mainnet DeFi contract events flow through
 * `EventEngine` and resolve to the expected `semantic` name using inline
 * contract-scoped taxonomy entries combined with `SEP41_TAXONOMY`.
 *
 * Captured mainnet transactions:
 * - Comet POOL/swap:          7d976f0ea12b731d7a83254e77e2b9660885c30a3d20ecdf4f1f584046b17999
 * - SoroswapPair swap:        3de9b53a907eeebe0ac760dbfb30b435e43af9db74dc68fa2f6ad4625a73726d
 * - Blend pool supply:        9d960bff5f9dd5d28460c511a0387a5b6cdc32b5ddbc2f0149dc958a4e2f2d93
 * - Phoenix XYK swap/sender:  c52e10b836d8c81db2dbaf286790769e5bd911d0726760c2a9d65d691fc82684
 */
import { describe, expect, it, vi } from "vitest";
import { SEP41_TAXONOMY } from "@orbital-stellar/abi-registry";
import type { TaxonomyEntry } from "@orbital-stellar/abi-registry";
import { EventEngine } from "../src/EventEngine.js";
import type { ContractEmittedEvent } from "../src/index.js";

const COMET_POOL_ID = "CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM";
const SOROSWAP_PAIR_ID = "CAM7DY53G63XA4AJRS24Z6VFYAFSSF76C3RZ45BE5YU3FQS5255OOABP";
const BLEND_POOL_ID = "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD";
const PHOENIX_XYK_ID = "CBHCRSVX3ZZ7EGTSYMKPEFGZNWRVCSESQR3UABET4MIW52N4EVU6BIZX";

// Captured from mainnet tx 7d976f0ea12b731d7a83254e77e2b9660885c30a3d20ecdf4f1f584046b17999 (ledger 65950640)
const COMET_SWAP_RECORD = {
  type: "contract_event",
  contract_id: COMET_POOL_ID,
  created_at: "2026-12-12T03:01:17Z",
  topics: ["AAAADwAAAARQT09M", "AAAADwAAAARzd2Fw"],
  data: "AAAAEQAAAAEAAAAFAAAADwAAAAZjYWxsZXIAAAAAABIAAAAB+j/o/AmP2jb0c8wpq5ZXXJKlCu0gsnF7SsD40hhwBNIAAAAPAAAAD3Rva2VuX2Ftb3VudF9pbgAAAAAKAAAAAAAAAAAAAAAAAACAOwAAAA8AAAAQdG9rZW5fYW1vdW50X291dAAAAAoAAAAAAAAAAAAAAAAAjy1UAAAADwAAAAh0b2tlbl9pbgAAABIAAAABre/OWa7lKWj3YGHUlMJSW3Vln6QpamX0me8p5WR35JYAAAAPAAAACXRva2VuX291dAAAAAAAABIAAAAB9dY2s8jXzG7hE8SbmuCde2oc7rMwUvMBIanSieZmJ1M=",
};

// Captured from mainnet tx 3de9b53a907eeebe0ac760dbfb30b435e43af9db74dc68fa2f6ad4625a73726d (ledger 65951666)
const SOROSWAP_SWAP_RECORD = {
  type: "contract_event",
  contract_id: SOROSWAP_PAIR_ID,
  created_at: "2026-12-12T04:26:48Z",
  topics: ["AAAADgAAAAxTb3Jvc3dhcFBhaXI=", "AAAADwAAAARzd2Fw"],
  data: "AAAAEQAAAAEAAAAFAAAADwAAAAthbW91bnRfMF9pbgAAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAA8AAAAMYW1vdW50XzBfb3V0AAAACgAAAAAAAAAAAAAAAAevaNMAAAAPAAAAC2Ftb3VudF8xX2luAAAAAAoAAAAAAAAAAAAAAAAA8cDrAAAADwAAAAxhbW91bnRfMV9vdXQAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAA8AAAACdG8AAAAAABIAAAABOIEfglVhH3gC5ZxvN8BinCVe0kCF49d0XT4JaQ89Zng=",
};

// Captured from mainnet tx 9d960bff5f9dd5d28460c511a0387a5b6cdc32b5ddbc2f0149dc958a4e2f2d93 (ledger 65950798)
const BLEND_SUPPLY_RECORD = {
  type: "contract_event",
  contract_id: BLEND_POOL_ID,
  created_at: "2026-12-12T03:14:27Z",
  topics: [
    "AAAADwAAAAZzdXBwbHkAAA==",
    "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
    "AAAAEgAAAAHDqzFQg2uWEDj8Pmz0XyfQAsmsz8xqj9ZUxEsr93IBXA==",
  ],
  data: "AAAAEAAAAAEAAAACAAAACgAAAAAAAAAAAAAAAAESD6MAAAAKAAAAAAAAAAAAAAAAAOuf4w==",
};

// Captured from mainnet tx c52e10b836d8c81db2dbaf286790769e5bd911d0726760c2a9d65d691fc82684 (ledger 65950654)
const PHOENIX_SWAP_RECORD = {
  type: "contract_event",
  contract_id: PHOENIX_XYK_ID,
  created_at: "2026-12-12T03:02:27Z",
  topics: ["AAAADgAAAARzd2Fw", "AAAADgAAAAZzZW5kZXIAAA=="],
  data: "AAAAEgAAAAH6P+j8CY/aNvRzzCmrlldckqUK7SCycXtKwPjSGHAE0g==",
};

const COMET_SWAP_ENTRY: TaxonomyEntry = {
  id: "mainnet-comet-swap",
  version: "1.0.0",
  name: "swap.executed",
  title: "Comet pool swap",
  description: "Comet liquidity pool swap event with map-shaped payload.",
  match: {
    topics: [
      { kind: "symbol", symbol: "POOL" },
      { kind: "symbol", symbol: "swap" },
    ],
    dataShape: "map",
  },
  scope: { kind: "contract", contractIds: [COMET_POOL_ID] },
  provenance: {
    submittedBy: "@kelvinokwudili52-stack",
    submittedAt: "2026-12-17T00:00:00Z",
    sources: [
      "https://stellar.expert/explorer/public/tx/7d976f0ea12b731d7a83254e77e2b9660885c30a3d20ecdf4f1f584046b17999",
    ],
  },
};

const SOROSWAP_SWAP_ENTRY: TaxonomyEntry = {
  id: "mainnet-soroswap-swap",
  version: "1.0.0",
  name: "swap.executed",
  title: "Soroswap pair swap",
  description: "Soroswap pair swap event.",
  match: {
    topics: [
      { kind: "any", type: "string" },
      { kind: "symbol", symbol: "swap" },
    ],
    dataShape: "map",
  },
  scope: { kind: "contract", contractIds: [SOROSWAP_PAIR_ID] },
  provenance: {
    submittedBy: "@kelvinokwudili52-stack",
    submittedAt: "2026-12-17T00:00:00Z",
    sources: [
      "https://stellar.expert/explorer/public/tx/3de9b53a907eeebe0ac760dbfb30b435e43af9db74dc68fa2f6ad4625a73726d",
    ],
  },
};

const BLEND_SUPPLY_ENTRY: TaxonomyEntry = {
  id: "mainnet-blend-supply",
  version: "1.0.0",
  name: "loan.supply.deposited",
  title: "Blend pool supply",
  description: "Blend lending pool supply deposit event.",
  match: {
    topics: [
      { kind: "symbol", symbol: "supply" },
      { kind: "any", type: "address" },
      { kind: "any", type: "address" },
    ],
    dataShape: "vec",
  },
  scope: { kind: "contract", contractIds: [BLEND_POOL_ID] },
  provenance: {
    submittedBy: "@kelvinokwudili52-stack",
    submittedAt: "2026-12-17T00:00:00Z",
    sources: [
      "https://stellar.expert/explorer/public/tx/9d960bff5f9dd5d28460c511a0387a5b6cdc32b5ddbc2f0149dc958a4e2f2d93",
    ],
  },
};

const INLINE_ENTRIES: ReadonlyArray<TaxonomyEntry> = [
  COMET_SWAP_ENTRY,
  SOROSWAP_SWAP_ENTRY,
  BLEND_SUPPLY_ENTRY,
];

function buildEngine(taxonomy: ReadonlyArray<TaxonomyEntry>): {
  engine: EventEngine;
  simulateRecord: (record: unknown) => void;
} {
  const engine = new EventEngine({ network: "mainnet", abiRegistry: false, taxonomy });

  let capturedOnMessage: ((record: unknown) => void) | null = null;

  vi.spyOn((engine as any).server, "operations").mockImplementation(() => ({
    join() {
      return this;
    },
    cursor: () => ({
      stream: (callbacks: { onmessage: (r: unknown) => void }) => {
        capturedOnMessage = callbacks.onmessage;
        return () => {};
      },
    }),
  }));

  engine.start();

  return {
    engine,
    simulateRecord: (record) => {
      if (!capturedOnMessage) throw new Error("Stream not opened");
      capturedOnMessage(record);
    },
  };
}

function deliveredEvent(
  engine: EventEngine,
  simulateRecord: (record: unknown) => void,
  record: Record<string, unknown>,
): ContractEmittedEvent | undefined {
  const watcher = engine.subscribeContract("sub1", {
    filters: [{ contractIds: [String(record.contract_id)] }],
  });
  const events: ContractEmittedEvent[] = [];
  watcher.on("contract.emitted", (e) => events.push(e as ContractEmittedEvent));
  simulateRecord(record);
  return events[0];
}

describe("EventEngine - semantic resolution on real mainnet DeFi events", () => {
  it("resolves Comet POOL/swap to swap.executed with contract scope", () => {
    const { engine, simulateRecord } = buildEngine([...SEP41_TAXONOMY, ...INLINE_ENTRIES]);
    const event = deliveredEvent(engine, simulateRecord, COMET_SWAP_RECORD);

    expect(event?.semantic).toEqual({
      name: "swap.executed",
      entryId: "mainnet-comet-swap",
      entryVersion: "1.0.0",
      scope: "contract",
      deprecated: false,
    });
  });

  it("resolves SoroswapPair swap to swap.executed", () => {
    const { engine, simulateRecord } = buildEngine([...SEP41_TAXONOMY, ...INLINE_ENTRIES]);
    const event = deliveredEvent(engine, simulateRecord, SOROSWAP_SWAP_RECORD);

    expect(event?.semantic).toEqual({
      name: "swap.executed",
      entryId: "mainnet-soroswap-swap",
      entryVersion: "1.0.0",
      scope: "contract",
      deprecated: false,
    });
  });

  it("resolves Blend pool supply to loan.supply.deposited", () => {
    const { engine, simulateRecord } = buildEngine([...SEP41_TAXONOMY, ...INLINE_ENTRIES]);
    const event = deliveredEvent(engine, simulateRecord, BLEND_SUPPLY_RECORD);

    expect(event?.semantic).toEqual({
      name: "loan.supply.deposited",
      entryId: "mainnet-blend-supply",
      entryVersion: "1.0.0",
      scope: "contract",
      deprecated: false,
    });
  });

  it("leaves semantic undefined for unmatched Phoenix XYK swap/sender event", () => {
    const { engine, simulateRecord } = buildEngine([...SEP41_TAXONOMY, ...INLINE_ENTRIES]);
    const event = deliveredEvent(engine, simulateRecord, PHOENIX_SWAP_RECORD);

    expect(event).toBeDefined();
    expect(event?.semantic).toBeUndefined();
  });

  it("enforces dataShape from the real payload (wrong dataShape: vec does not match map-shaped Comet swap)", () => {
    const wrongShapeComet: TaxonomyEntry = {
      ...COMET_SWAP_ENTRY,
      id: "mainnet-comet-swap-wrong-shape",
      match: {
        ...COMET_SWAP_ENTRY.match,
        dataShape: "vec",
      },
    };
    const { engine, simulateRecord } = buildEngine([...SEP41_TAXONOMY, wrongShapeComet]);
    const event = deliveredEvent(engine, simulateRecord, COMET_SWAP_RECORD);

    expect(event).toBeDefined();
    expect(event?.semantic).toBeUndefined();
  });
});
