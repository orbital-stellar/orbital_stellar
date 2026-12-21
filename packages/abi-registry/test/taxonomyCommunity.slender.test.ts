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
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/slender.json");
const SLENDER_POOL_ID = "CCL2KTHYOVMNNOFDT7PEAHACUBYVFLRH2LYWVQB6IPMHHAVUBC7ZUUC2";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sym(name: string): string {
  return xdr.ScVal.scvSymbol(name).toXDR("base64");
}

function addr(strkey: string): string {
  return new Address(strkey).toScVal().toXDR("base64");
}

const WHO = Keypair.random().publicKey();
const RECEIVER = Keypair.random().publicKey();
const ASSET = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

// Synthetic events built from Slender's verified SEP-48 event spec
// (a 7-day mainnet scan returned no live Slender events).
const syntheticDepositTopics = [sym("deposit"), addr(WHO)];
const syntheticWithdrawTopics = [sym("withdraw"), addr(WHO)];
const syntheticBorrowTopics = [sym("borrow"), addr(WHO)];
const syntheticRepayTopics = [sym("repay"), addr(WHO)];
const syntheticLiquidationTopics = [sym("liquidation"), addr(WHO)];
const syntheticFlashLoanTopics = [sym("flash_loan"), addr(WHO), addr(RECEIVER), addr(ASSET)];
const syntheticReserveUsedAsCollEnabledTopics = [sym("reserve_used_as_coll_enabled"), addr(WHO)];

describe("taxonomy/community/slender.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(6);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves syntheticDeposit to loan.supply.deposited", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SLENDER_POOL_ID,
      topics: syntheticDepositTopics.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(match?.entryId).toBe("slender-deposit");
    expect(match?.name).toBe("loan.supply.deposited");
  });

  it("resolves syntheticWithdraw to loan.supply.withdrawn", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SLENDER_POOL_ID,
      topics: syntheticWithdrawTopics.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(match?.entryId).toBe("slender-withdraw");
    expect(match?.name).toBe("loan.supply.withdrawn");
  });

  it("resolves syntheticBorrow to loan.borrowed", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SLENDER_POOL_ID,
      topics: syntheticBorrowTopics.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(match?.entryId).toBe("slender-borrow");
    expect(match?.name).toBe("loan.borrowed");
  });

  it("resolves syntheticRepay to loan.repaid", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SLENDER_POOL_ID,
      topics: syntheticRepayTopics.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(match?.entryId).toBe("slender-repay");
    expect(match?.name).toBe("loan.repaid");
  });

  it("resolves syntheticLiquidation to loan.liquidated", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SLENDER_POOL_ID,
      topics: syntheticLiquidationTopics.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(match?.entryId).toBe("slender-liquidation");
    expect(match?.name).toBe("loan.liquidated");
  });

  it("resolves syntheticFlashLoan to loan.flash_loan.executed", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SLENDER_POOL_ID,
      topics: syntheticFlashLoanTopics.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(match?.entryId).toBe("slender-flash-loan");
    expect(match?.name).toBe("loan.flash_loan.executed");
  });

  it("resolves reserve_used_as_coll_enabled (single-value data) to null", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const match = resolver.resolve({
      contractId: SLENDER_POOL_ID,
      topics: syntheticReserveUsedAsCollEnabledTopics.map(resolvableTopicFromXdr),
      dataShape: "scalar",
    });
    expect(match).toBeNull();
  });
});
