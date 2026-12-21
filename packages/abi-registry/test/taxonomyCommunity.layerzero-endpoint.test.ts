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
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/layerzero-endpoint.json");
const LZ_ENDPOINT_ID = "CCQLLRE5JBAWYCW3KTWOIWLMFDUOKROQVZNSALQMGOSXNW3ERUOWTZGK";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" | undefined {
  const val = xdr.ScVal.fromXDR(dataXdr, "base64");
  const sw = val.switch().name;
  if (sw === "scvVoid") return "void";
  if (sw === "scvMap") return "map";
  if (sw === "scvVec") return "vec";
  return "scalar";
}

// Real mainnet packet_sent (tx dce99354bbbd6a6603b9a7047dd8c6db21191e4600b5d4ce73b00583ac9459df)
const PACKET_SENT_TOPICS = ["AAAADwAAAAtwYWNrZXRfc2VudAA="];
const PACKET_SENT_DATA =
  "AAAAEQAAAAEAAAADAAAADwAAAA5lbmNvZGVkX3BhY2tldAAAAAAADQAAAJkBAAAAAAAAAAMAAHeIme85hkiFIC6+ACf/a2tcBZp6F85QvFNgbj7ayd32jHIAAHXY08rqT71OFnyM/ZfvC67sZ0n77Y2Kq/l03eFo5NR+6b+AJBmaQRZnMlwreB7LbWBVJfW5DhOu2mCwpUY5UlaKYLGqNZYusQca2ZSPZcrdZfjztygZ1+bCNH/9LVQZszikAAAAAAANYW0AAAAAAAAPAAAAB29wdGlvbnMAAAAADQAAACYAAwEAIQEAAAAAAAAAAAAAAAAAAw1AAAAAAAAAAAAAAAAAACYloAAAAAAADwAAAAxzZW5kX2xpYnJhcnkAAAASAAAAAavDkQjdBe7M9jSizQ6oSsPjy9hlDjnM9CCvqJ5v6UGj";

// Real mainnet packet_verified (tx f82796d468d4b77ec548052d9635a2b45bb3d54dd7525c44eabff04f23869aca)
const PACKET_VERIFIED_TOPICS = [
  "AAAADwAAAA9wYWNrZXRfdmVyaWZpZWQA",
  "AAAAEQAAAAEAAAADAAAADwAAAAVub25jZQAAAAAAAAUAAAAAAAAAYwAAAA8AAAAGc2VuZGVyAAAAAAANAAAAIAAAAAAAAAAAAAAAABTkobE79/lDyP98Uftg+pZKKY2SAAAADwAAAAdzcmNfZWlkAAAAAAMAAHWe",
  "AAAAEgAAAAFdZyyyGzr83aVFRsf1uf00aSDkH4/o856Djl1710NVRg==",
];
const PACKET_VERIFIED_DATA =
  "AAAAEQAAAAEAAAABAAAADwAAAAxwYXlsb2FkX2hhc2gAAAANAAAAIJC9ijhBOCeqfcCnB4oawBuy+O+LluDSvkBQfykpPEhK";

// Real mainnet packet_delivered (tx 9d710ac6ff6228cb83a66399ce96161752aa7937d10f7e957cbac6ed5d9afaca)
const PACKET_DELIVERED_TOPICS = [
  "AAAADwAAABBwYWNrZXRfZGVsaXZlcmVk",
  "AAAAEQAAAAEAAAADAAAADwAAAAVub25jZQAAAAAAAAUAAAAAAAAAYwAAAA8AAAAGc2VuZGVyAAAAAAANAAAAIAAAAAAAAAAAAAAAABTkobE79/lDyP98Uftg+pZKKY2SAAAADwAAAAdzcmNfZWlkAAAAAAMAAHWe",
  "AAAAEgAAAAFdZyyyGzr83aVFRsf1uf00aSDkH4/o856Djl1710NVRg==",
];
const PACKET_DELIVERED_DATA = "AAAAEQAAAAEAAAAA";

describe("taxonomy/community/layerzero-endpoint.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves real mainnet packet_sent, packet_verified, and packet_delivered", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

    const sent = resolver.resolve({
      contractId: LZ_ENDPOINT_ID,
      topics: PACKET_SENT_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(PACKET_SENT_DATA),
    });
    expect(sent?.entryId).toBe("layerzero-packet-sent");
    expect(sent?.name).toBe("bridge.message.sent");

    const verified = resolver.resolve({
      contractId: LZ_ENDPOINT_ID,
      topics: PACKET_VERIFIED_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(PACKET_VERIFIED_DATA),
    });
    expect(verified?.entryId).toBe("layerzero-packet-verified");
    expect(verified?.name).toBe("bridge.message.approved");

    const delivered = resolver.resolve({
      contractId: LZ_ENDPOINT_ID,
      topics: PACKET_DELIVERED_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(PACKET_DELIVERED_DATA),
    });
    expect(delivered?.entryId).toBe("layerzero-packet-delivered");
    expect(delivered?.name).toBe("bridge.message.delivered");
  });

  it("resolves endpoint admin event default_send_library_set to null", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const adminTopics = [xdr.ScVal.scvSymbol("default_send_library_set").toXDR("base64")];
    const match = resolver.resolve({
      contractId: LZ_ENDPOINT_ID,
      topics: adminTopics.map(resolvableTopicFromXdr),
      dataShape: "map",
    });
    expect(match).toBeNull();
  });
});
