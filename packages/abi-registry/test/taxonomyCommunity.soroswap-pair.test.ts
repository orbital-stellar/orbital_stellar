import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Address, Keypair, xdr } from "@stellar/stellar-sdk";
import {
  SEP41_TAXONOMY,
  TaxonomyResolver,
  resolvableTopicFromXdr,
  validateTaxonomyEntry,
} from "../src/index.js";
import type { TaxonomyEntry } from "../src/taxonomy.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/soroswap-pair.json");
const SOROSWAP_PAIR_ID = "CAM7DY53G63XA4AJRS24Z6VFYAFSSF76C3RZ45BE5YU3FQS5255OOABP";
const OTHER_CONTRACT_ID = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" | undefined {
  const val = xdr.ScVal.fromXDR(dataXdr, "base64");
  const sw = val.switch().name;
  if (sw === "scvVoid") return "void";
  if (sw === "scvMap") return "map";
  if (sw === "scvVec") return "vec";
  return "scalar";
}

// Real mainnet SoroswapPair swap (tx 3de9b53a907eeebe0ac760dbfb30b435e43af9db74dc68fa2f6ad4625a73726d)
const SWAP_TOPICS = ["AAAADgAAAAxTb3Jvc3dhcFBhaXI=", "AAAADwAAAARzd2Fw"];
const SWAP_DATA =
  "AAAAEQAAAAEAAAAFAAAADwAAAAthbW91bnRfMF9pbgAAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAA8AAAAMYW1vdW50XzBfb3V0AAAACgAAAAAAAAAAAAAAAAevaNMAAAAPAAAAC2Ftb3VudF8xX2luAAAAAAoAAAAAAAAAAAAAAAAA8cDrAAAADwAAAAxhbW91bnRfMV9vdXQAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAA8AAAACdG8AAAAAABIAAAABOIEfglVhH3gC5ZxvN8BinCVe0kCF49d0XT4JaQ89Zng=";

// Real mainnet SoroswapPair sync (tx 3de9b53a907eeebe0ac760dbfb30b435e43af9db74dc68fa2f6ad4625a73726d)
const SYNC_TOPICS = ["AAAADgAAAAxTb3Jvc3dhcFBhaXI=", "AAAADwAAAARzeW5j"];
const SYNC_DATA =
  "AAAAEQAAAAEAAAACAAAADwAAAA1uZXdfcmVzZXJ2ZV8wAAAAAAAACgAAAAAAAAAAAAAAFdSpvEoAAAAPAAAADW5ld19yZXNlcnZlXzEAAAAAAAAKAAAAAAAAAAAAAAACrZ0/+w==";

// Deposit and withdraw topics matching SoroswapPair's exact XDR layout
const DEPOSIT_TOPICS = [
  "AAAADgAAAAxTb3Jvc3dhcFBhaXI=",
  xdr.ScVal.scvSymbol("deposit").toXDR("base64"),
];
const WITHDRAW_TOPICS = [
  "AAAADgAAAAxTb3Jvc3dhcFBhaXI=",
  xdr.ScVal.scvSymbol("withdraw").toXDR("base64"),
];

describe("taxonomy/community/soroswap-pair.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves real mainnet swap to swap.executed", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SOROSWAP_PAIR_ID,
      topics: SWAP_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(SWAP_DATA),
    });
    expect(match?.entryId).toBe("soroswap-pair-swap");
    expect(match?.name).toBe("swap.executed");
  });

  it("resolves real mainnet sync to lp.reserves.updated", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SOROSWAP_PAIR_ID,
      topics: SYNC_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(SYNC_DATA),
    });
    expect(match?.entryId).toBe("soroswap-pair-sync");
    expect(match?.name).toBe("lp.reserves.updated");
  });

  it("resolves deposit to lp.deposited and withdraw to lp.withdrawn", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const dep = resolver.resolve({
      contractId: SOROSWAP_PAIR_ID,
      topics: DEPOSIT_TOPICS.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(dep?.entryId).toBe("soroswap-pair-deposit");
    expect(dep?.name).toBe("lp.deposited");

    const wdr = resolver.resolve({
      contractId: SOROSWAP_PAIR_ID,
      topics: WITHDRAW_TOPICS.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(wdr?.entryId).toBe("soroswap-pair-withdraw");
    expect(wdr?.name).toBe("lp.withdrawn");
  });

  it("does not match LP-token SEP-41 transfer as a Soroswap entry (resolves to asset.transferred with SEP-41)", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const lpTransferTopics = [
      xdr.ScVal.scvSymbol("transfer").toXDR("base64"),
      new Address(Keypair.random().publicKey()).toScVal().toXDR("base64"),
      new Address(Keypair.random().publicKey()).toScVal().toXDR("base64"),
    ];

    const match = resolver.resolve({
      contractId: SOROSWAP_PAIR_ID,
      interfaces: ["SEP-41"],
      topics: lpTransferTopics.map(resolvableTopicFromXdr),
      dataShape: "scalar",
    });
    expect(match?.name).toBe("asset.transferred");
    expect(match?.entryId).not.toMatch(/^soroswap-pair-/);
  });

  it("resolves a swap event with a different contractId to null", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: OTHER_CONTRACT_ID,
      topics: SWAP_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(SWAP_DATA),
    });
    expect(match).toBeNull();
  });
});
