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
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/soroswap-router-factory.json");
const SOROSWAP_ROUTER_ID = "CAG5LRYQ5JVEUI5TEID72EYOVX44TTUJT5BQR2J6J77FH65PCCFAJDDH";
const SOROSWAP_FACTORY_ID = "CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2";
const SOROSWAP_PAIR_ID = "CAM7DY53G63XA4AJRS24Z6VFYAFSSF76C3RZ45BE5YU3FQS5255OOABP";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" | undefined {
  const val = xdr.ScVal.fromXDR(dataXdr, "base64");
  const sw = val.switch().name;
  if (sw === "scvVoid") return "void";
  if (sw === "scvMap") return "map";
  if (sw === "scvVec") return "vec";
  return "scalar";
}

// Real mainnet SoroswapRouter swap (tx 3de9b53a907eeebe0ac760dbfb30b435e43af9db74dc68fa2f6ad4625a73726d)
const ROUTER_SWAP_TOPICS = ["AAAADgAAAA5Tb3Jvc3dhcFJvdXRlcgAA", "AAAADwAAAARzd2Fw"];
const ROUTER_SWAP_DATA =
  "AAAAEQAAAAEAAAADAAAADwAAAAdhbW91bnRzAAAAABAAAAABAAAAAgAAAAoAAAAAAAAAAAAAAAAA8cDrAAAACgAAAAAAAAAAAAAAAAevaNMAAAAPAAAABHBhdGgAAAAQAAAAAQAAAAIAAAASAAAAAa3vzlmu5Slo92Bh1JTCUlt1ZZ+kKWpl9JnvKeVkd+SWAAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dwAAAA8AAAACdG8AAAAAABIAAAABOIEfglVhH3gC5ZxvN8BinCVe0kCF49d0XT4JaQ89Zng=";

// Real mainnet SoroswapPair swap from the same tx 3de9b53a...
const PAIR_SWAP_TOPICS = ["AAAADgAAAAxTb3Jvc3dhcFBhaXI=", "AAAADwAAAARzd2Fw"];
const PAIR_SWAP_DATA =
  "AAAAEQAAAAEAAAAFAAAADwAAAAthbW91bnRfMF9pbgAAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAA8AAAAMYW1vdW50XzBfb3V0AAAACgAAAAAAAAAAAAAAAAevaNMAAAAPAAAAC2Ftb3VudF8xX2luAAAAAAoAAAAAAAAAAAAAAAAA8cDrAAAADwAAAAxhbW91bnRfMV9vdXQAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAA8AAAACdG8AAAAAABIAAAABOIEfglVhH3gC5ZxvN8BinCVe0kCF49d0XT4JaQ89Zng=";

// SoroswapFactory new_pair topics matching tx 3706e6bea89101afe7e4af88c77067231cd4cddc00cbedab251e02666925ab86
const FACTORY_NEW_PAIR_TOPICS = [
  xdr.ScVal.scvString("SoroswapFactory").toXDR("base64"),
  xdr.ScVal.scvSymbol("new_pair").toXDR("base64"),
];

describe("taxonomy/community/soroswap-router-factory.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves real mainnet router swap to swap.route.executed", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SOROSWAP_ROUTER_ID,
      topics: ROUTER_SWAP_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(ROUTER_SWAP_DATA),
    });
    expect(match?.entryId).toBe("soroswap-router-swap");
    expect(match?.name).toBe("swap.route.executed");
  });

  it("resolves factory new_pair to lp.pool.created", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SOROSWAP_FACTORY_ID,
      topics: FACTORY_NEW_PAIR_TOPICS.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(match?.entryId).toBe("soroswap-factory-new-pair");
    expect(match?.name).toBe("lp.pool.created");
  });

  it("does not match a Soroswap pair swap event (contract scope)", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SOROSWAP_PAIR_ID,
      topics: PAIR_SWAP_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(PAIR_SWAP_DATA),
    });
    expect(match).toBeNull();
  });
});
