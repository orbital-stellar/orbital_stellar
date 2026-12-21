import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { xdr } from "@stellar/stellar-sdk";
import {
  SEP41_TAXONOMY,
  TaxonomyResolver,
  resolvableTopicFromXdr,
  validateTaxonomyEntry,
} from "../src/index.js";
import type { TaxonomyEntry } from "../src/taxonomy.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/aquarius-pools.json");
const AQ_CP_POOL = "CCY2PXGMKNQHO7WNYXEWX76L2C5BH3JUW3RCATGUYKY7QQTRILBZIFWV";
const AQ_STABLE_POOL = "CCLZQDL5LY2DBPNNFBRKPSROGFGTT7Y7AI2SM6QUI3SUTTKA672X4PDF";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" | undefined {
  const val = xdr.ScVal.fromXDR(dataXdr, "base64");
  const sw = val.switch().name;
  if (sw === "scvVoid") return "void";
  if (sw === "scvMap") return "map";
  if (sw === "scvVec") return "vec";
  return "scalar";
}

// Real mainnet CP trade (tx 1274863757ce3b13d0a0b5b9b13d8cf1ddcb2c1cfd58c020c08cb80ded53f662)
const CP_TRADE_TOPICS = [
  "AAAADwAAAAV0cmFkZQAAAA==",
  "AAAAEgAAAAEohS9owZhIjjRvsSEu1QKQU3Ycwk9FM5LjU5ggGwgl5w==",
  "AAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dw==",
  "AAAAEgAAAAE9dGU3bb+Z2NIHq4gOZKW3kYCPYD+JOaiCc8FYaA56DQ==",
];
const CP_TRADE_DATA =
  "AAAAEAAAAAEAAAADAAAACgAAAAAAAAAAAAABIqg4zCsAAAAKAAAAAAAAAAAAAAAAeTpO8QAAAAoAAAAAAAAAAAAAAABvnMHY";

// Real mainnet stableswap trade (tx 064be2d5f1c867f20332388fabd090b6f13e364dd3233531156585b75e1cfb56)
const STABLE_TRADE_TOPICS = [
  "AAAADwAAAAV0cmFkZQAAAA==",
  "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
  "AAAAEgAAAAHQqkbHxLhSzj1ToK8wJcg0rZNesYMEefcOLZ5dDnpOMg==",
  "AAAAEgAAAAF+PhVJVLU2uCLF41bwPsfCQlddzKTjcRGTxGx2XT7wIA==",
];
const STABLE_TRADE_DATA =
  "AAAAEAAAAAEAAAADAAAACgAAAAAAAAAAAAAAAAAfXwgAAAAKAAAAAAAAAAAAAAAAAB9ZogAAAAoAAAAAAAAAAAAAAAAAAAgI";

// Real mainnet deposit_liquidity (tx a97cffe0ae0d193bc9676789715b222c49b2f45812ed64f0dd34036578a4ef6c)
const DEPOSIT_TOPICS = [
  "AAAADwAAABFkZXBvc2l0X2xpcXVpZGl0eQAAAA==",
  "AAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dw==",
  "AAAAEgAAAAEohS9owZhIjjRvsSEu1QKQU3Ycwk9FM5LjU5ggGwgl5w==",
];
const DEPOSIT_DATA =
  "AAAAEAAAAAEAAAADAAAACgAAAAAAAAAAAAAAIdV9qLAAAAAKAAAAAAAAAAAAAAABcSkX5AAAAAoAAAAAAAAAAAAAA3TBpm8/";

// Real mainnet withdraw_liquidity (tx dcf051484779e0fdc877fa749be5ca8bffe3157b50de94c448e61d7cee748e2a)
const WITHDRAW_TOPICS = [
  "AAAADwAAABJ3aXRoZHJhd19saXF1aWRpdHkAAA==",
  "AAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dw==",
  "AAAAEgAAAAEohS9owZhIjjRvsSEu1QKQU3Ycwk9FM5LjU5ggGwgl5w==",
];
const WITHDRAW_DATA =
  "AAAAEAAAAAEAAAADAAAACgAAAAAAAAAAAAAANtMegOkAAAAKAAAAAAAAAAAAAAACVvw2TAAAAAoAAAAAAAAAAAAABZfAGrfy";

// Real mainnet update_reserves (tx dcf051484779e0fdc877fa749be5ca8bffe3157b50de94c448e61d7cee748e2a)
const RESERVES_TOPICS = ["AAAADwAAAA91cGRhdGVfcmVzZXJ2ZXMA"];
const RESERVES_DATA = "AAAAEAAAAAEAAAACAAAACgAAAAAAAAAAAAAjP2kE/JAAAAAKAAAAAAAAAAAAVECZLiDHtA==";

// Real mainnet claim_reward (tx de5b376f1b4986d090404366f584c9c4114cec36939f7fe90d6dc263b2c29e02)
const CLAIM_TOPICS = [
  "AAAADwAAAAxjbGFpbV9yZXdhcmQ=",
  "AAAAEgAAAAEohS9owZhIjjRvsSEu1QKQU3Ycwk9FM5LjU5ggGwgl5w==",
  "AAAAEgAAAAAAAAAACBfyq9XzNPPIDieeznYeAEJdj2h523jGJSSMWGU1mbQ=",
];
const CLAIM_DATA = "AAAAEAAAAAEAAAABAAAACgAAAAAAAAAAAAAAAAAALwE=";

describe("taxonomy/community/aquarius-pools.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves real mainnet trade from both constant-product and stableswap pools to swap.executed", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

    const cpMatch = resolver.resolve({
      contractId: AQ_CP_POOL,
      topics: CP_TRADE_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(CP_TRADE_DATA),
    });
    expect(cpMatch?.entryId).toBe("aquarius-pool-trade");
    expect(cpMatch?.name).toBe("swap.executed");

    const stableMatch = resolver.resolve({
      contractId: AQ_STABLE_POOL,
      topics: STABLE_TRADE_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(STABLE_TRADE_DATA),
    });
    expect(stableMatch?.entryId).toBe("aquarius-pool-trade");
    expect(stableMatch?.name).toBe("swap.executed");
  });

  it("resolves real mainnet deposit_liquidity, withdraw_liquidity, and update_reserves", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

    const dep = resolver.resolve({
      contractId: AQ_CP_POOL,
      topics: DEPOSIT_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(DEPOSIT_DATA),
    });
    expect(dep?.entryId).toBe("aquarius-pool-deposit-liquidity");
    expect(dep?.name).toBe("lp.deposited");

    const wdr = resolver.resolve({
      contractId: AQ_CP_POOL,
      topics: WITHDRAW_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(WITHDRAW_DATA),
    });
    expect(wdr?.entryId).toBe("aquarius-pool-withdraw-liquidity");
    expect(wdr?.name).toBe("lp.withdrawn");

    const res = resolver.resolve({
      contractId: AQ_CP_POOL,
      topics: RESERVES_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(RESERVES_DATA),
    });
    expect(res?.entryId).toBe("aquarius-pool-update-reserves");
    expect(res?.name).toBe("lp.reserves.updated");
  });

  it("resolves real mainnet claim_reward to null", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: AQ_CP_POOL,
      topics: CLAIM_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(CLAIM_DATA),
    });
    expect(match).toBeNull();
  });
});
