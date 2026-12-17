import { describe, expect, it } from "vitest";
import { TaxonomyResolver } from "../abi-registry/src/taxonomyResolver.js";
import { SEP41_TAXONOMY } from "../abi-registry/src/wellKnownTaxonomy.js";
import type { ResolvableEvent, TaxonomyEntry } from "../abi-registry/src/index.js";

const POOL_ID = "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD";

const ENTRIES: ReadonlyArray<TaxonomyEntry> = [
  { id: "blend-v2-supply", version: "1.0.0", name: "blend-v2-supply", title: "Blend v2 supply", description: "Supply deposits for the Blend v2 Fixed pool.", match: { topics: [{ kind: "symbol", symbol: "supply" }, { kind: "any", type: "address" }, { kind: "any", type: "address" }], dataShape: "vec", trailingTopics: "forbidden" }, parameters: { asset: { from: "topic", index: 1, type: "address" }, account: { from: "topic", index: 2, type: "address" } }, scope: { kind: "contract", contractIds: [POOL_ID] }, provenance: { submittedBy: "@test", submittedAt: "2026-01-01T00:00:00Z", sources: ["https://example.org"] } },
  { id: "blend-v2-withdraw", version: "1.0.0", name: "blend-v2-withdraw", title: "Blend v2 withdraw", description: "Supply withdrawals for the Blend v2 Fixed pool.", match: { topics: [{ kind: "symbol", symbol: "withdraw" }, { kind: "any", type: "address" }, { kind: "any", type: "address" }], dataShape: "vec", trailingTopics: "forbidden" }, parameters: { asset: { from: "topic", index: 1, type: "address" }, account: { from: "topic", index: 2, type: "address" } }, scope: { kind: "contract", contractIds: [POOL_ID] }, provenance: { submittedBy: "@test", submittedAt: "2026-01-01T00:00:00Z", sources: ["https://example.org"] } },
  { id: "blend-v2-supply-collateral", version: "1.0.0", name: "blend-v2-supply-collateral", title: "Blend v2 supply collateral", description: "Collateral supply deposits for the Blend v2 Fixed pool.", match: { topics: [{ kind: "symbol", symbol: "supply_collateral" }, { kind: "any", type: "address" }, { kind: "any", type: "address" }], dataShape: "vec", trailingTopics: "forbidden" }, parameters: { asset: { from: "topic", index: 1, type: "address" }, account: { from: "topic", index: 2, type: "address" } }, scope: { kind: "contract", contractIds: [POOL_ID] }, provenance: { submittedBy: "@test", submittedAt: "2026-01-01T00:00:00Z", sources: ["https://example.org"] } },
  { id: "blend-v2-withdraw-collateral", version: "1.0.0", name: "blend-v2-withdraw-collateral", title: "Blend v2 withdraw collateral", description: "Collateral withdrawals for the Blend v2 Fixed pool.", match: { topics: [{ kind: "symbol", symbol: "withdraw_collateral" }, { kind: "any", type: "address" }, { kind: "any", type: "address" }], dataShape: "vec", trailingTopics: "forbidden" }, parameters: { asset: { from: "topic", index: 1, type: "address" }, account: { from: "topic", index: 2, type: "address" } }, scope: { kind: "contract", contractIds: [POOL_ID] }, provenance: { submittedBy: "@test", submittedAt: "2026-01-01T00:00:00Z", sources: ["https://example.org"] } },
  { id: "blend-v2-repay", version: "1.0.0", name: "blend-v2-repay", title: "Blend v2 repay", description: "Repay of borrowed amount for the Blend v2 Fixed pool.", match: { topics: [{ kind: "symbol", symbol: "repay" }, { kind: "any", type: "address" }, { kind: "any", type: "address" }], dataShape: "vec", trailingTopics: "forbidden" }, parameters: { asset: { from: "topic", index: 1, type: "address" }, account: { from: "topic", index: 2, type: "address" } }, scope: { kind: "contract", contractIds: [POOL_ID] }, provenance: { submittedBy: "@test", submittedAt: "2026-01-01T00:00:00Z", sources: ["https://example.org"] } },
];

describe("Blend v2 Fixed pool taxonomy entries", () => {
  const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...ENTRIES]);

  it.each(ENTRIES)("resolves %s to its expected name", (entry) => {
    const symbol = entry.name.replace("blend-v2-", "");
    const event: ResolvableEvent = {
      contractId: POOL_ID,
      topics: [{ kind: "symbol", symbol }],
      dataShape: "vec",
    };
    const result = resolver.resolve(event);
    expect(result?.name).toBe(entry.name);
    expect(result?.entryId).toBe(entry.id);
    expect(result?.scope).toBe("contract");
    expect(result?.deprecated).toBe(false);
  });

  it("resolves null for a different contract id", () => {
    const event: ResolvableEvent = {
      contractId: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
      topics: [{ kind: "symbol", symbol: "supply" }],
      dataShape: "vec",
    };
    expect(resolver.resolve(event)).toBeNull();
  });

  it("resolves null when a required address topic is missing", () => {
    const event: ResolvableEvent = {
      contractId: POOL_ID,
      topics: [{ kind: "symbol", symbol: "supply" }],
      dataShape: "vec",
    };
    expect(resolver.resolve(event)).toBeNull();
  });

  it("resolves null when dataShape does not match", () => {
    const event: ResolvableEvent = {
      contractId: POOL_ID,
      topics: [{ kind: "symbol", symbol: "supply" }, { kind: "any", type: "address" }, { kind: "any", type: "address" }],
    };
    expect(resolver.resolve(event)).toBeNull();
  });

  it("does not add borrow when no real borrow event captured", () => {
    expect(ENTRIES.map((e) => e.id)).not.toContain("blend-v2-borrow");
  });
});
