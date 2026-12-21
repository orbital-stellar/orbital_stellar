import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address, xdr } from "@stellar/stellar-sdk";
import {
  SEP41_TAXONOMY,
  TaxonomyResolver,
  resolvableTopicFromXdr,
  validateTaxonomyEntry,
} from "../src/index.js";
import type { TaxonomyEntry } from "../src/taxonomy.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/aquarius-router.json");
const AQUARIUS_ROUTER_ID = "CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" | undefined {
  const val = xdr.ScVal.fromXDR(dataXdr, "base64");
  const sw = val.switch().name;
  if (sw === "scvVoid") return "void";
  if (sw === "scvMap") return "map";
  if (sw === "scvVec") return "vec";
  return "scalar";
}

// Real mainnet 2-token swap (tx 4250970c0e4f03ca309892c06e31931c495d7e1c45f24c55b5058b93c397b86d)
const SWAP_2_TOKEN_TOPICS = [
  "AAAADwAAAARzd2Fw",
  "AAAAEAAAAAEAAAACAAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dwAAABIAAAABre/OWa7lKWj3YGHUlMJSW3Vln6QpamX0me8p5WR35JY=",
  "AAAAEgAAAAEjWFyv4kvSLXejIeGBcd89ipgsg44eEaD8pVuDAA3WEQ==",
];
const SWAP_2_TOKEN_DATA =
  "AAAAEAAAAAEAAAAFAAAAEgAAAAE8+iVhwrKqEUvKWKDlZFP06ZwNGR1pFLzhZywtUHoQIQAAABIAAAABre/OWa7lKWj3YGHUlMJSW3Vln6QpamX0me8p5WR35JYAAAASAAAAASW0/NhZrsL6Y0hDjEibPDwQyYttIb5P08swy2iVPvl3AAAACQAAAAAAAAAAAAAAAAR8EkAAAAAJAAAAAAAAAAAAAAAAJLolfA==";

// 3-token vec swap topic (same structure as tx 913c9393ad20367d001f916961810d6141f0a99238485d34e9d7bdb1ea94ab12)
const SWAP_3_TOKEN_TOPICS = [
  "AAAADwAAAARzd2Fw",
  xdr.ScVal.scvVec([
    new Address("CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA").toScVal(),
    new Address("CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75").toScVal(),
    new Address("CAUIKL3IYGMERDRUN6YSCLWVAKIFG5Q4YJHUKM4S4NJZQIA3BAS6OJPK").toScVal(),
  ]).toXDR("base64"),
  "AAAAEgAAAAEjWFyv4kvSLXejIeGBcd89ipgsg44eEaD8pVuDAA3WEQ==",
];

// Real mainnet claim (tx c329657a5c04f276e2a9a4552b7e3da245bf493219ece6a4cd7a49cb767a4f16)
const CLAIM_TOPICS = [
  "AAAADwAAAAVjbGFpbQAAAA==",
  "AAAAEAAAAAEAAAACAAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dwAAABIAAAABre/OWa7lKWj3YGHUlMJSW3Vln6QpamX0me8p5WR35JY=",
  "AAAAEgAAAAAAAAAA7Md3HrdcqsIHX0m8mWaqbDjyH7+caldYax6PaALC9V0=",
];
const CLAIM_DATA =
  "AAAAEAAAAAEAAAADAAAAEgAAAAFCyAWnDouK5xX9Wnck9GTKlcePoyNYYbb0ToVl2mwYgAAAABIAAAABKIUvaMGYSI40b7EhLtUCkFN2HMJPRTOS41OYIBsIJecAAAAJAAAAAAAAAAAAAAAAaHh76Q==";

describe("taxonomy/community/aquarius-router.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(1);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves 2-token and 3-token vec swap events to swap.route.executed", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

    const match2 = resolver.resolve({
      contractId: AQUARIUS_ROUTER_ID,
      topics: SWAP_2_TOKEN_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(SWAP_2_TOKEN_DATA),
    });
    expect(match2?.entryId).toBe("aquarius-router-swap");
    expect(match2?.name).toBe("swap.route.executed");

    const match3 = resolver.resolve({
      contractId: AQUARIUS_ROUTER_ID,
      topics: SWAP_3_TOKEN_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(SWAP_2_TOKEN_DATA),
    });
    expect(match3?.entryId).toBe("aquarius-router-swap");
    expect(match3?.name).toBe("swap.route.executed");
  });

  it("resolves real mainnet claim to null", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: AQUARIUS_ROUTER_ID,
      topics: CLAIM_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(CLAIM_DATA),
    });
    expect(match).toBeNull();
  });

  it("pins the vec-topic rule: a typed { any, address } matcher at slot 1 does NOT match", () => {
    const typedVariant: TaxonomyEntry = {
      ...entries[0]!,
      id: "aquarius-router-swap-typed-slot1",
      match: {
        ...entries[0]!.match,
        topics: [
          { kind: "symbol", symbol: "swap" },
          { kind: "any", type: "address" },
          { kind: "any", type: "address" },
        ],
      },
    };
    const resolver = new TaxonomyResolver([typedVariant]);
    const match = resolver.resolve({
      contractId: AQUARIUS_ROUTER_ID,
      topics: SWAP_2_TOKEN_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(SWAP_2_TOKEN_DATA),
    });
    expect(match).toBeNull();
  });
});
