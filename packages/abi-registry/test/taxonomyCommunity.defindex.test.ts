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
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/defindex.json");
const VAULT_ID = "CBNKCU3HGFKHFOF7JTGXQCNKE3G3DXS5RDBQUKQMIIECYKXPIOUGB2S3";
const STRATEGY_ID = "CDB2WMKQQNVZMEBY7Q7GZ5C7E7IAFSNMZ7GGVD6WKTCEWK7XOIAVZSAP";
const FACTORY_ID = "CDKFHFJIET3A73A2YN4KV7NSV32S6YGQMUFH3DNJXLBWL4SKEGVRNFKI";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" | undefined {
  const val = xdr.ScVal.fromXDR(dataXdr, "base64");
  const sw = val.switch().name;
  if (sw === "scvVoid") return "void";
  if (sw === "scvMap") return "map";
  if (sw === "scvVec") return "vec";
  return "scalar";
}

// Real mainnet DeFindexVault withdraw (tx e5b9345d60cd6f0dffd4ffbba539d8a03b546fa89df327089bc13dbf62b60e74)
const VAULT_WITHDRAW_TOPICS = ["AAAADgAAAA1EZUZpbmRleFZhdWx0AAAA", "AAAADwAAAAh3aXRoZHJhdw=="];
const VAULT_WITHDRAW_DATA =
  "AAAAEQAAAAEAAAAFAAAADwAAABFhbW91bnRzX3dpdGhkcmF3bgAAAAAAABAAAAABAAAAAQAAAAoAAAAAAAAAAAAAAAANHpr7AAAADwAAABBkZl90b2tlbnNfYnVybmVkAAAACgAAAAAAAAAAAAAAAA0X1zsAAAAPAAAAGnRvdGFsX21hbmFnZWRfZnVuZHNfYmVmb3JlAAAAAAAQAAAAAQAAAAEAAAARAAAAAQAAAAUAAAAPAAAABWFzc2V0AAAAAAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklgAAAA8AAAALaWRsZV9hbW91bnQAAAAACgAAAAAAAAAAAAAAAFlzk9IAAAAPAAAAD2ludmVzdGVkX2Ftb3VudAAAAAAKAAAAAAAAAAAAAAFlgVROGAAAAA8AAAAUc3RyYXRlZ3lfYWxsb2NhdGlvbnMAAAAQAAAAAQAAAAIAAAARAAAAAQAAAAMAAAAPAAAABmFtb3VudAAAAAAACgAAAAAAAAAAAAABZYFUThgAAAAPAAAABnBhdXNlZAAAAAAAAAAAAAAAAAAPAAAAEHN0cmF0ZWd5X2FkZHJlc3MAAAASAAAAAcOrMVCDa5YQOPw+bPRfJ9ACyazPzGqP1lTESyv3cgFcAAAAEQAAAAEAAAADAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAAAAAAAAAAADwAAAAZwYXVzZWQAAAAAAAAAAAABAAAADwAAABBzdHJhdGVneV9hZGRyZXNzAAAAEgAAAAGlG/Sc3v8GCYLanbiMuEd/Prc17cO7bnYnKSECSjL7SAAAAA8AAAAMdG90YWxfYW1vdW50AAAACgAAAAAAAAAAAAABZdrH4eoAAAAPAAAAE3RvdGFsX3N1cHBseV9iZWZvcmUAAAAACgAAAAAAAAAAAAABZSJD6NQAAAAPAAAACndpdGhkcmF3ZXIAAAAAABIAAAAAAAAAAJjQnSY7Ty8fXI+OyMc9baoMUJ/8fD++EsJvROj6qC1L";

// Real mainnet BlendStrategy deposit (tx 38917934cba85913725d208943a2d8f6cfdeacf9f131689a359de51aeda45c84)
const STRATEGY_DEPOSIT_TOPICS = ["AAAADgAAAA1CbGVuZFN0cmF0ZWd5AAAA", "AAAADwAAAAdkZXBvc2l0AA=="];
const STRATEGY_DEPOSIT_DATA =
  "AAAAEQAAAAEAAAACAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAAERnjBAAAADwAAAARmcm9tAAAAEgAAAAGBrKX9DWN8TgfhQGOIFGRwK9RcFHAtNuezI/mit9+p8g==";

// Real mainnet BlendStrategy withdraw (tx a71b413d15efff87b26c981d0553692aea940af63710b38e468b0761ae2ccf0c)
const STRATEGY_WITHDRAW_TOPICS = ["AAAADgAAAA1CbGVuZFN0cmF0ZWd5AAAA", "AAAADwAAAAh3aXRoZHJhdw=="];
const STRATEGY_WITHDRAW_DATA =
  "AAAAEQAAAAEAAAACAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAITfqVnAAAADwAAAARmcm9tAAAAEgAAAAFaoVNnMVRyuL9MzXgJqibNsd5diMMKKgxCCCwq70OoYA==";

// DeFindexFactory create topics matching tx 1c02066ed909b33eef7f3464dcb9390e2337e8af0afc14d3396884456490a0fa
const FACTORY_CREATE_TOPICS = [
  xdr.ScVal.scvString("DeFindexFactory").toXDR("base64"),
  xdr.ScVal.scvSymbol("create").toXDR("base64"),
];

describe("taxonomy/community/defindex.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves vault withdraw, strategy deposit/withdraw, and factory create", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

    const vw = resolver.resolve({
      contractId: VAULT_ID,
      topics: VAULT_WITHDRAW_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(VAULT_WITHDRAW_DATA),
    });
    expect(vw?.entryId).toBe("defindex-vault-withdraw");
    expect(vw?.name).toBe("vault.withdrawn");

    const sd = resolver.resolve({
      contractId: STRATEGY_ID,
      topics: STRATEGY_DEPOSIT_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(STRATEGY_DEPOSIT_DATA),
    });
    expect(sd?.entryId).toBe("defindex-strategy-deposit");
    expect(sd?.name).toBe("vault.strategy.deposited");

    const sw = resolver.resolve({
      contractId: STRATEGY_ID,
      topics: STRATEGY_WITHDRAW_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(STRATEGY_WITHDRAW_DATA),
    });
    expect(sw?.entryId).toBe("defindex-strategy-withdraw");
    expect(sw?.name).toBe("vault.strategy.withdrawn");

    const fc = resolver.resolve({
      contractId: FACTORY_ID,
      topics: FACTORY_CREATE_TOPICS.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(fc?.entryId).toBe("defindex-factory-create");
    expect(fc?.name).toBe("vault.created");
  });

  it("leaves the vault's share-token SEP-41 burn to SEP41_TAXONOMY", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const burnTopics = [
      xdr.ScVal.scvSymbol("burn").toXDR("base64"),
      new Address(Keypair.random().publicKey()).toScVal().toXDR("base64"),
    ];
    const match = resolver.resolve({
      contractId: VAULT_ID,
      interfaces: ["SEP-41"],
      topics: burnTopics.map(resolvableTopicFromXdr),
      dataShape: "scalar",
    });
    expect(match?.name).toBe("asset.burned");
    expect(match?.entryId).not.toMatch(/^defindex-/);
  });
});
