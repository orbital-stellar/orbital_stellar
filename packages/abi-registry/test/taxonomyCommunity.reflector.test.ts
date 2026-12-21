import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { xdr } from "@stellar/stellar-sdk";
import Ajv2020 from "ajv/dist/2020.js";
import {
  SEP41_TAXONOMY,
  TaxonomyResolver,
  findTaxonomyConflicts,
  resolvableTopicFromXdr,
  validateTaxonomyEntry,
} from "../src/index.js";
import type { TaxonomyEntry } from "../src/taxonomy.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/reflector.json");
const SCHEMA_PATH = resolve(HERE, "../schema/taxonomy.schema.json");

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];
const taxonomySchema = JSON.parse(readFileSync(SCHEMA_PATH, "utf-8")) as Record<string, unknown>;

const ajv = new Ajv2020({ allErrors: true });
ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/);
const validateAgainstSchema = ajv.compile(taxonomySchema);

/** Mirrors `EventEngine.sniffDataShape` in `@orbital-stellar/pulse-core`. */
function sniffDataShape(rawValue: unknown): "void" | "scalar" | "map" | "vec" | undefined {
  if (typeof rawValue !== "string" || rawValue === "") return undefined;
  let scval: xdr.ScVal;
  try {
    scval = xdr.ScVal.fromXDR(rawValue, "base64");
  } catch {
    return undefined;
  }
  switch (scval.switch().name) {
    case "scvVoid":
      return "void";
    case "scvVec":
      return "vec";
    case "scvMap":
      return "map";
    default:
      return "scalar";
  }
}

type CapturedOracleEvent = {
  readonly label: string;
  readonly contractId: string;
  readonly txHash: string;
  readonly ledger: number;
  readonly topic: readonly string[];
  readonly value: string;
};

/**
 * Live mainnet Reflector `update` events captured from Soroban RPC on 2026-12-20
 * across all three production Reflector oracles.
 */
const CAPTURED_EVENTS: readonly CapturedOracleEvent[] = [
  {
    label: "Stellar pubnet prices",
    contractId: "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M",
    txHash: "12a522b9e2b15a931c100589d0dd6c4909f3bb08da68abee6b1ee1c4089d4568",
    ledger: 66101869,
    topic: ["AAAADwAAAAlSRUZMRUNUT1IAAAA=", "AAAADwAAAAZ1cGRhdGUAAA==", "AAAABQAAAaKVRahg"],
    value:
      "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",
  },
  {
    label: "External CEX/DEX",
    contractId: "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
    txHash: "3d6dede799c37d79cf20707cdc83854860f7614f43393f80740e1503f66eb7c4",
    ledger: 66101872,
    topic: ["AAAADwAAAAlSRUZMRUNUT1IAAAA=", "AAAADwAAAAZ1cGRhdGUAAA==", "AAAABQAAAaKVRahg"],
    value:
      "AAAAEQAAAAEAAAABAAAADwAAAAt1cGRhdGVfZGF0YQAAAAAQAAAAAQAAAAwAAAAQAAAAAQAAAAIAAAAPAAAAA0JUQwAAAAAKAAAAAAAAAABAnsvrf4gRQwAAABAAAAABAAAAAgAAAA8AAAADRVRIAAAAAAoAAAAAAAAAAAIlGM6qlm4FAAAAEAAAAAEAAAACAAAADwAAAARVU0RUAAAACgAAAAAAAAAAAABa5TjUFUEAAAAQAAAAAQAAAAIAAAAPAAAAA1hSUAAAAAAKAAAAAAAAAAAAAEc+x2t0GAAAABAAAAABAAAAAgAAAA8AAAADU09MAAAAAAoAAAAAAAAAAAAVUNW64rutAAAAEAAAAAEAAAACAAAADwAAAARVU0RDAAAACgAAAAAAAAAAAABbAOo8E30AAAAQAAAAAQAAAAIAAAAPAAAAA0FEQQAAAAAKAAAAAAAAAAAAAAwdtCuD4AAAABAAAAABAAAAAgAAAA8AAAAEQVZBWAAAAAoAAAAAAAAAAAACIlOXPPmDAAAAEAAAAAEAAAACAAAADwAAAARMSU5LAAAACgAAAAAAAAAAAALSn4ZH/b4AAAAQAAAAAQAAAAIAAAAPAAAAA1hMTQAAAAAKAAAAAAAAAAAAAAqkk5HetgAAABAAAAABAAAAAgAAAA8AAAADVU5JAAAAAAoAAAAAAAAAAAABlC3EJZcQAAAAEAAAAAEAAAACAAAADwAAAARFVVJDAAAACgAAAAAAAAAAAABhEo1uVM4=",
  },
  {
    label: "Fiat FX",
    contractId: "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC",
    txHash: "0d3d6e477b08e53b3280f07804bfb9513bc830f51587775e2c407bd4a3693cd7",
    ledger: 66101869,
    topic: ["AAAADwAAAAlSRUZMRUNUT1IAAAA=", "AAAADwAAAAZ1cGRhdGUAAA==", "AAAABQAAAaKVRahg"],
    value:
      "AAAAEQAAAAEAAAABAAAADwAAAAt1cGRhdGVfZGF0YQAAAAAQAAAAAQAAABgAAAAQAAAAAQAAAAIAAAAPAAAAA0VVUgAAAAAKAAAAAAAAAAAAAGE6P7TfDAAAABAAAAABAAAAAgAAAA8AAAADR0JQAAAAAAoAAAAAAAAAAAAAdEQ2tqb0AAAAEAAAAAEAAAACAAAADwAAAANDQUQAAAAACgAAAAAAAAAAAAA/BuHB4YAAAAAQAAAAAQAAAAIAAAAPAAAAA0JSTAAAAAAKAAAAAAAAAAAAABAHo871xAAAABAAAAABAAAAAgAAAA8AAAADSlBZAAAAAAoAAAAAAAAAAAAAAJAaBPy4AAAAEAAAAAEAAAACAAAADwAAAANDTlkAAAAACgAAAAAAAAAAAAANkJvYerIAAAAQAAAAAQAAAAIAAAAPAAAAA01YTgAAAAAKAAAAAAAAAAAAAASJsgcd5wAAABAAAAABAAAAAgAAAA8AAAADS1JXAAAAAAoAAAAAAAAAAAAAABFRZjejAAAAEAAAAAEAAAACAAAADwAAAANUUlkAAAAACgAAAAAAAAAAAAABxOSss1IAAAAQAAAAAQAAAAIAAAAPAAAAA0FSUwAAAAAKAAAAAAAAAAAAAAAOVuA2LgAAABAAAAABAAAAAgAAAA8AAAADUEVOAAAAAAoAAAAAAAAAAAAAGi1F+SFcAAAAEAAAAAEAAAACAAAADwAAAANWRVMAAAAACgAAAAAAAAAAAAAAGMGpxZoAAAAQAAAAAQAAAAIAAAAPAAAAA0NMUAAAAAAKAAAAAAAAAAAAAAAW+xrKtAAAABAAAAABAAAAAgAAAA8AAAADQ1JDAAAAAAoAAAAAAAAAAAAAADSbn6S3AAAAEAAAAAEAAAACAAAADwAAAANDREYAAAAACgAAAAAAAAAAAAAAChqEWpoAAAAQAAAAAQAAAAIAAAAPAAAAA0NPUAAAAAAKAAAAAAAAAAAAAAAGuuLoeAAAABAAAAABAAAAAgAAAA8AAAADSEtEAAAAAAoAAAAAAAAAAAAAC5uYvTPxAAAAEAAAAAEAAAACAAAADwAAAANJTlIAAAAACgAAAAAAAAAAAAAA/Da0vI0AAAAQAAAAAQAAAAIAAAAPAAAAA05HTgAAAAAKAAAAAAAAAAAAAAAQ5ms8wAAAABAAAAABAAAAAgAAAA8AAAADUEhQAAAAAAoAAAAAAAAAAAAAAWrf4llEAAAAEAAAAAEAAAACAAAADwAAAANSVUIAAAAACgAAAAAAAAAAAAABF9wSWB4AAAAQAAAAAQAAAAIAAAAPAAAAA1pBUgAAAAAKAAAAAAAAAAAAAAUg54YnWwAAABAAAAABAAAAAgAAAA8AAAADWEFVAAAAAAoAAAAAAAAAAAUXS0j+mKmRAAAAEAAAAAEAAAACAAAADwAAAANLRVMAAAAACgAAAAAAAAAAAAAAspAMMBw=",
  },
];

const NON_REFLECTOR_CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

describe("community taxonomy: Reflector oracles", () => {
  it("validates against both validateTaxonomyEntry and taxonomy.schema.json", () => {
    expect(entries.length).toBe(1);
    for (const entry of entries) {
      const result = validateTaxonomyEntry(entry);
      expect(result.valid ? [] : result.errors).toEqual([]);
      expect(result.valid).toBe(true);

      const schemaOk = validateAgainstSchema(entry);
      expect(validateAgainstSchema.errors ?? []).toEqual([]);
      expect(schemaOk).toBe(true);
    }
  });

  it("constructs TaxonomyResolver alongside SEP41_TAXONOMY with zero conflicts", () => {
    expect(findTaxonomyConflicts([...SEP41_TAXONOMY, ...entries])).toEqual([]);
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    expect(resolver.size).toBe(SEP41_TAXONOMY.length + entries.length);
  });

  it.each(CAPTURED_EVENTS)(
    "resolves live mainnet update event from $label ($contractId) to oracle.price.updated",
    (captured) => {
      const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
      const dataShape = sniffDataShape(captured.value);
      expect(dataShape).toBe("map");

      const resolution = resolver.resolve({
        contractId: captured.contractId,
        topics: captured.topic.map((t) => resolvableTopicFromXdr(t)),
        dataShape,
      });

      expect(resolution).toEqual({
        name: "oracle.price.updated",
        entryId: "reflector-price-update",
        entryVersion: "1.0.0",
        scope: "contract",
        deprecated: false,
      });
    },
  );

  it("returns null for the same Reflector topics emitted by a non-Reflector contract", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const sample = CAPTURED_EVENTS[0]!;
    const resolution = resolver.resolve({
      contractId: NON_REFLECTOR_CONTRACT,
      topics: sample.topic.map((t) => resolvableTopicFromXdr(t)),
      dataShape: sniffDataShape(sample.value),
    });

    expect(resolution).toBeNull();
  });
});
