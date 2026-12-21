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
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/cctp-message-transmitter.json");
const MESSAGE_TRANSMITTER_ID = "CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV";
const TOKEN_MESSENGER_MINTER_ID = "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" | undefined {
  const val = xdr.ScVal.fromXDR(dataXdr, "base64");
  const sw = val.switch().name;
  if (sw === "scvVoid") return "void";
  if (sw === "scvMap") return "map";
  if (sw === "scvVec") return "vec";
  return "scalar";
}

// Real mainnet message_sent (tx 56b097c4de393aea357d6d1dbbc103fca3e39499844319728a8b7707b05e9624)
const MESSAGE_SENT_TOPICS = ["AAAADwAAAAxtZXNzYWdlX3NlbnQ="];
const MESSAGE_SENT_DATA =
  "AAAAEQAAAAEAAAABAAAADwAAAAdtZXNzYWdlAAAAAA0AAAF4AAAAAQAAABsAAAAGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJo3c//R/zYfgxXWKa3xfT5HMP0AppAHFUMe1LFCre0gAAAAAAAAAAAAAAACi1oOnGIaW62qU2IZs6IoyBaM9dAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAfQAAAAAAAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklgAAAAAAAAAAAAAAANw1w5PcJ7WxSgfBEClGfye14qULAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABKAVBNg07RFvor93W+dleCBtmB+3ogAEOMpz4j/ApYVRNzSwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

// Real mainnet message_received (tx b16a82fd7e9361cae43fbdd50194bcba70ca898372729a80d15b046d16bc2cb3)
const MESSAGE_RECEIVED_TOPICS = [
  "AAAADwAAABBtZXNzYWdlX3JlY2VpdmVk",
  "AAAAEgAAAAFyvSD/L4KBgBuwW3wpF5AmkzJW+rr+sT6U79jdvPzykQ==",
  "AAAADQAAACCfu8vexwYEUnUc2IXYvl/ZMSawvYdltow+RgZY7EDENQ==",
  "AAAAAwAAA+g=",
];
const MESSAGE_RECEIVED_DATA =
  "AAAAEQAAAAEAAAADAAAADwAAAAxtZXNzYWdlX2JvZHkAAAANAAABPAAAAAEAAAAAAAAAAAAAAACDNYn81u224I9MfDLU9xtUvaApE3K9IP8vgoGAG7BbfCkXkCaTMlb6uv6xPpTv2N28/PKRAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAkoDgAAAAAAAAAAAAAAABLke9B16o3Y3kiQbOYpWqlNqUtrwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAF2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAATgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA+6ZZwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4R0FaWkpUUlg2NEdLNUtYSUtEQklIVVlaS1lQQUNGQlBNRDdPVDZKSk9NQUZVWUZIQ0xRWkk3VzIAAAAPAAAABnNlbmRlcgAAAAAADQAAACAAAAAAAAAAAAAAAAAotaDpxiGlutqlNiGbOiKMgWjPXQAAAA8AAAANc291cmNlX2RvbWFpbgAAAAAAAAMAAAAG";

describe("taxonomy/community/cctp-message-transmitter.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("reports bytes for a bytes_n(32) nonce topic via resolvableTopicFromXdr", () => {
    expect(resolvableTopicFromXdr(MESSAGE_RECEIVED_TOPICS[2]!)).toEqual({
      kind: "value",
      type: "bytes",
    });
  });

  it("resolves real mainnet message_sent to bridge.message.sent and message_received to bridge.message.delivered", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

    const sent = resolver.resolve({
      contractId: MESSAGE_TRANSMITTER_ID,
      topics: MESSAGE_SENT_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(MESSAGE_SENT_DATA),
    });
    expect(sent?.entryId).toBe("cctp-message-sent");
    expect(sent?.name).toBe("bridge.message.sent");

    const received = resolver.resolve({
      contractId: MESSAGE_TRANSMITTER_ID,
      topics: MESSAGE_RECEIVED_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(MESSAGE_RECEIVED_DATA),
    });
    expect(received?.entryId).toBe("cctp-message-received");
    expect(received?.name).toBe("bridge.message.delivered");
  });

  it("does not ambiguously match events from TokenMessengerMinter in the same transaction", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);
    const onOtherContract = resolver.resolve({
      contractId: TOKEN_MESSENGER_MINTER_ID,
      topics: MESSAGE_SENT_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(MESSAGE_SENT_DATA),
    });
    expect(onOtherContract).toBeNull();
  });
});
