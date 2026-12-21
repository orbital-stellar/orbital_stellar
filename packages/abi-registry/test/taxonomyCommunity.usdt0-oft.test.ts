import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SEP41_TAXONOMY,
  TaxonomyResolver,
  resolvableTopicFromXdr,
  validateTaxonomyEntry,
} from "../src/index.js";
import type { TaxonomyEntry } from "../src/taxonomy.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/usdt0-oft.json");
const USDT0_OFT_ID = "CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6";
const OTHER_CONTRACT_ID = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

// Real mainnet oft_sent (tx f948b8665b6ad811c5c4b299e31411f2fd46b813e49e3fb742d6ea54e81a560d)
const OFT_SENT_TOPICS = [
  "AAAADwAAAAhvZnRfc2VudA==",
  "AAAADQAAACCBnrHTJDx+QoEFMin93DpFkit6MRDtmiTVM3tGh2NTKA==",
  "AAAAAwAAdZ4=",
  "AAAAEgAAAAAAAAAAVmENbauEgNZ6MeOA03vWxILGs1XZpUmI1CrAoTJ6ahU=",
];

// Real mainnet oft_received (tx 9d710ac6ff6228cb83a66399ce96161752aa7937d10f7e957cbac6ed5d9afaca)
const OFT_RECEIVED_TOPICS = [
  "AAAADwAAAAxvZnRfcmVjZWl2ZWQ=",
  "AAAADQAAACB/vSvYBe0+gU+8JmoBpc/ufZFDI3EJaiPxIqW3nmexQw==",
  "AAAAAwAAdZ4=",
  "AAAAEgAAAAAAAAAAVmENbauEgNZ6MeOA03vWxILGs1XZpUmI1CrAoTJ6ahU=",
];

describe("taxonomy/community/usdt0-oft.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves real mainnet oft_sent to bridge.transfer.sent", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: USDT0_OFT_ID,
      topics: OFT_SENT_TOPICS.map(resolvableTopicFromXdr),
      dataShape: "map",
    });

    expect(match?.entryId).toBe("usdt0-oft-sent");
    expect(match?.name).toBe("bridge.transfer.sent");
  });

  it("resolves real mainnet oft_received to bridge.transfer.received", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: USDT0_OFT_ID,
      topics: OFT_RECEIVED_TOPICS.map(resolvableTopicFromXdr),
      dataShape: "map",
    });

    expect(match?.entryId).toBe("usdt0-oft-received");
    expect(match?.name).toBe("bridge.transfer.received");
  });

  it("returns null for the same topics on a different contractId", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    expect(
      resolver.resolve({
        contractId: OTHER_CONTRACT_ID,
        topics: OFT_SENT_TOPICS.map(resolvableTopicFromXdr),
        dataShape: "map",
      }),
    ).toBeNull();
    expect(
      resolver.resolve({
        contractId: OTHER_CONTRACT_ID,
        topics: OFT_RECEIVED_TOPICS.map(resolvableTopicFromXdr),
        dataShape: "map",
      }),
    ).toBeNull();
  });
});
