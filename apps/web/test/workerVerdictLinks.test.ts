import { afterEach, describe, expect, it, vi } from "vitest";
import { VerdictList } from "@/components/workers/VerdictList";
import { getOperatorStore, stellarExpertTxUrl, type OperatorVerdict } from "@/lib/workers";

const REAL_HASH = "3389e9f0f1a65f19736cacf544c2e825313e8447f569233bb8db39aa607c8889";

/** Serialises the element tree; VerdictList has no hooks, so it needs no renderer. */
function render(txHash: string | null): string {
  const verdict: OperatorVerdict = {
    id: "v0",
    operatorId: "op",
    at: 0,
    outcome: "success",
    latencyMs: 100,
    txHash,
  };
  return JSON.stringify(VerdictList({ verdicts: [verdict] }));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("seeded operator verdicts", () => {
  it("are all marked as having no transaction", () => {
    const verdicts = getOperatorStore().getAll();
    expect(verdicts.length).toBeGreaterThan(0);
    expect(verdicts.filter((v) => v.txHash !== null)).toEqual([]);
  });
});

describe("stellarExpertTxUrl", () => {
  it("links a real hash to the testnet explorer by default", () => {
    vi.stubEnv("ORBITAL_NETWORK", undefined);
    expect(stellarExpertTxUrl(REAL_HASH)).toBe(
      `https://stellar.expert/explorer/testnet/tx/${REAL_HASH}`,
    );
  });

  it("maps mainnet to the explorer's public path", () => {
    vi.stubEnv("ORBITAL_NETWORK", "mainnet");
    expect(stellarExpertTxUrl(REAL_HASH)).toBe(
      `https://stellar.expert/explorer/public/tx/${REAL_HASH}`,
    );
  });
});

describe("VerdictList", () => {
  it("shows a sample label and no link for a seeded verdict", () => {
    const tree = render(null);
    expect(tree).toContain("sample");
    expect(tree).not.toContain('"type":"a"');
  });

  it("links a verdict with a real transaction hash", () => {
    const tree = render(REAL_HASH);
    expect(tree).toContain(`"href":"${stellarExpertTxUrl(REAL_HASH)}"`);
    expect(tree).toContain("tx ↗");
    expect(tree).not.toContain("sample");
  });
});
