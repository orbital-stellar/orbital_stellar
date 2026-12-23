import { readFileSync } from "node:fs";
import { xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  SEP41_TAXONOMY,
  TaxonomyResolver,
  projectTaxonomyParameters,
  resolvableTopicFromXdr,
  validateTaxonomyEntry,
} from "../src/index.js";
import type { TaxonomyEntry } from "../src/taxonomy.js";

const POOL_ID = "CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD";
const OTHER_ID = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

const entries = JSON.parse(
  readFileSync(new URL("../taxonomy/community/blend-v2-fixed-pool.json", import.meta.url), "utf-8"),
) as TaxonomyEntry[];

// Real mainnet events captured with getEvents on 2026-12-23.
const CAPTURED = {
  // tx 6dcb2a467c798bb743c3c2e858845a7a942d9f216cc72be0350e39c03871e6bf
  supply: {
    name: "loan.supply.deposited",
    topics: [
      "AAAADwAAAAZzdXBwbHkAAA==",
      "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
      "AAAAEgAAAAHDqzFQg2uWEDj8Pmz0XyfQAsmsz8xqj9ZUxEsr93IBXA==",
    ],
    data: "AAAAEAAAAAEAAAACAAAACgAAAAAAAAAAAAAAAAAb3c8AAAAKAAAAAAAAAAAAAAAAABfz4A==",
  },
  // tx 83dbfbbda00c6d37f2021727d0b4cb4fe64abeaca1e16f5861ddbd193c51b37a
  withdraw: {
    name: "loan.supply.withdrawn",
    topics: [
      "AAAADwAAAAh3aXRoZHJhdw==",
      "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
      "AAAAEgAAAAHDqzFQg2uWEDj8Pmz0XyfQAsmsz8xqj9ZUxEsr93IBXA==",
    ],
    data: "AAAAEAAAAAEAAAACAAAACgAAAAAAAAAAAAAAAghJiZsAAAAKAAAAAAAAAAAAAAABvzbAnw==",
  },
  // tx df51a93ed18855539caeb8b5a785261a63d85ab525d3945a0009c9294b3c10f8
  supply_collateral: {
    name: "loan.collateral.deposited",
    topics: [
      "AAAADwAAABFzdXBwbHlfY29sbGF0ZXJhbAAAAA==",
      "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
      "AAAAEgAAAAAAAAAAMrKJoVyVnWCyS1HaJ8gmNfjJvzuWWTR17KYwR9+oa54=",
    ],
    data: "AAAAEAAAAAEAAAACAAAACgAAAAAAAAAAAAAAABi63yAAAAAKAAAAAAAAAAAAAAAAFUG2XA==",
  },
  // tx 0c79f1175baa0ee46542131f42e9c7049f4c1f592991d2eb5f2212889ce8a560
  withdraw_collateral: {
    name: "loan.collateral.withdrawn",
    topics: [
      "AAAADwAAABN3aXRoZHJhd19jb2xsYXRlcmFsAA==",
      "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
      "AAAAEgAAAAAAAAAAfIBJksbyK6tZPnx6txkyThz0XtZmuALpnILsaRyAoMY=",
    ],
    data: "AAAAEAAAAAEAAAACAAAACgAAAAAAAAAAAAAAACQYuQAAAAAKAAAAAAAAAAAAAAAAHwbhWg==",
  },
  // tx 345f36c1efe1c9ebb48638a9e7550b29adac39af1f3b3137bcfacee538a5c8f5
  repay: {
    name: "loan.repaid",
    topics: [
      "AAAADwAAAAVyZXBheQAAAA==",
      "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
      "AAAAEgAAAAAAAAAAfY1ysgkhSTlp9EDOPEfRrrZ9hs2o1qxfQuK8KgrYXpk=",
    ],
    data: "AAAAEAAAAAEAAAACAAAACgAAAAAAAAAAAAAAACHymhoAAAAKAAAAAAAAAAAAAAAAGt6FQw==",
  },
};

function shape(data: string): "void" | "scalar" | "map" | "vec" {
  const kind = xdr.ScVal.fromXDR(data, "base64").switch().name;
  if (kind === "scvVoid") return "void";
  if (kind === "scvVec") return "vec";
  if (kind === "scvMap") return "map";
  return "scalar";
}

const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

function resolve(topics: string[], data: string, contractId = POOL_ID) {
  return resolver.resolve({
    contractId,
    topics: topics.map(resolvableTopicFromXdr),
    dataShape: shape(data),
  });
}

describe("taxonomy/community/blend-v2-fixed-pool.json", () => {
  it("has only valid entries, one per captured event", () => {
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(entries.map((e) => e.name)).toEqual(Object.values(CAPTURED).map((c) => c.name));
  });

  it.each(Object.entries(CAPTURED))("resolves a real %s event", (_, event) => {
    const match = resolve(event.topics, event.data);
    expect(match?.name).toBe(event.name);
    expect(match?.scope).toBe("contract");

    const entry = entries.find((e) => e.id === match?.entryId)!;
    expect(projectTaxonomyParameters(entry, event)).toEqual({
      values: {
        asset: expect.stringMatching(/^C[A-Z2-7]{55}$/),
        account: expect.stringMatching(/^[CG][A-Z2-7]{55}$/),
      },
    });
  });

  it("does not resolve the same event from another contract", () => {
    const { topics, data } = CAPTURED.supply;
    expect(resolve(topics, data, OTHER_ID)).toBeNull();
  });

  it("does not resolve a supply event missing an address topic", () => {
    const { topics, data } = CAPTURED.supply;
    expect(resolve(topics.slice(0, 2), data)).toBeNull();
  });
});
