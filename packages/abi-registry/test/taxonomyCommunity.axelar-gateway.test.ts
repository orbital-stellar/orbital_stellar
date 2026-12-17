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
const ENTRIES_PATH = resolve(HERE, "../taxonomy/community/axelar-gateway.json");
const AXELAR_GATEWAY_ID = "CD6VSKXB4HY2DWU7EP2PUIYTBJBJ36LDJXEZN4NSXFYF5YP37DDFX6NF";

const entries = JSON.parse(readFileSync(ENTRIES_PATH, "utf-8")) as TaxonomyEntry[];

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" | undefined {
  const val = xdr.ScVal.fromXDR(dataXdr, "base64");
  const sw = val.switch().name;
  if (sw === "scvVoid") return "void";
  if (sw === "scvMap") return "map";
  if (sw === "scvVec") return "vec";
  return "scalar";
}

// Real mainnet contract_called (tx 3c77f132adf774d2791ccbcb77570dd2052323031037f22d564ef758999618ad)
const CONTRACT_CALLED_TOPICS = [
  "AAAADwAAAA9jb250cmFjdF9jYWxsZWQA",
  "AAAAEgAAAAFGFiHFOa1CxwfY9ymjQzhdYwxhFFUCUDyJoEDU3+SIQQ==",
  "AAAADgAAAAZheGVsYXIAAA==",
  "AAAADgAAAEFheGVsYXIxYXFjajU0bHp6MHJrMjJndnFnY244ZnI1dHg0cnp3ZHY1d3Y1ajlkbW5hY2dlZnZkN3d6c3kyajJtcgAAAA==",
  "AAAADQAAACB9cHWh1EUgoxk1OFVbFqakf3MORF3L7KFOab6eLeyr+Q==",
];
const CONTRACT_CALLED_DATA =
  "AAAAEAAAAAEAAAABAAAADQAAAmAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABHhycGwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJHhBNhkg/BWNeDbs6kBZnfgCnUEVy6hiQykeOuHULz+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABsMJNXGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOEdBTlBYUkc2RUJCTDNFRUZEQjdKN1MyM0xWWk81STJFQVQySUM2T1lFQ08zNFFMNDVYVTJWVVA2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAInJNM2ZCZk5lODRvdnkxRGpzb1Y2NnhFWG1hYWJ2Mm9vSjgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

// Real mainnet message_approved (tx df13893efd0cf6190f8346c93d4e5dfe0dca215f7439eb6c5a4e080a2e4d2bf1)
const MESSAGE_APPROVED_TOPICS = [
  "AAAADwAAABBtZXNzYWdlX2FwcHJvdmVk",
  "AAAAEQAAAAEAAAAFAAAADwAAABBjb250cmFjdF9hZGRyZXNzAAAAEgAAAAFGFiHFOa1CxwfY9ymjQzhdYwxhFFUCUDyJoEDU3+SIQQAAAA8AAAAKbWVzc2FnZV9pZAAAAAAADgAAAEoweDU2MjhkMGZlMGZmM2JhNzNjYTRlY2VmMDJjOWZlODZkMzEwZTM3YTMzODgwMjU4NGQzNzY1YjQ5MDI2Yzg0OWUtODE0NDM0MAAAAAAADwAAAAxwYXlsb2FkX2hhc2gAAAANAAAAIIx40QKjawHbE11pweT/dgaNDNczkoToQMsy/MjBfiSnAAAADwAAAA5zb3VyY2VfYWRkcmVzcwAAAAAADgAAAEFheGVsYXIxYXFjajU0bHp6MHJrMjJndnFnY244ZnI1dHg0cnp3ZHY1d3Y1ajlkbW5hY2dlZnZkN3d6c3kyajJtcgAAAAAAAA8AAAAMc291cmNlX2NoYWluAAAADgAAAAZheGVsYXIAAA==",
];
const MESSAGE_APPROVED_DATA = "AAAAEAAAAAEAAAAA";

// Real mainnet message_executed (tx 04f1f1eb0fc6a29e10ac982d7c216e713e0e353634d8d7a0ad8b3c087add2d4d)
const MESSAGE_EXECUTED_TOPICS = [
  "AAAADwAAABBtZXNzYWdlX2V4ZWN1dGVk",
  "AAAAEQAAAAEAAAAFAAAADwAAABBjb250cmFjdF9hZGRyZXNzAAAAEgAAAAFGFiHFOa1CxwfY9ymjQzhdYwxhFFUCUDyJoEDU3+SIQQAAAA8AAAAKbWVzc2FnZV9pZAAAAAAADgAAAEoweDU2MjhkMGZlMGZmM2JhNzNjYTRlY2VmMDJjOWZlODZkMzEwZTM3YTMzODgwMjU4NGQzNzY1YjQ5MDI2Yzg0OWUtODE0NDM0MAAAAAAADwAAAAxwYXlsb2FkX2hhc2gAAAANAAAAIIx40QKjawHbE11pweT/dgaNDNczkoToQMsy/MjBfiSnAAAADwAAAA5zb3VyY2VfYWRkcmVzcwAAAAAADgAAAEFheGVsYXIxYXFjajU0bHp6MHJrMjJndnFnY244ZnI1dHg0cnp3ZHY1d3Y1ajlkbW5hY2dlZnZkN3d6c3kyajJtcgAAAAAAAA8AAAAMc291cmNlX2NoYWluAAAADgAAAAZheGVsYXIAAA==",
];
const MESSAGE_EXECUTED_DATA = "AAAAEAAAAAEAAAAA";

describe("taxonomy/community/axelar-gateway.json", () => {
  it("validates every entry and constructs a TaxonomyResolver with SEP41_TAXONOMY", () => {
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
    expect(() => new TaxonomyResolver([...SEP41_TAXONOMY, ...entries])).not.toThrow();
  });

  it("resolves real mainnet contract_called, message_approved, and message_executed", () => {
    const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

    const called = resolver.resolve({
      contractId: AXELAR_GATEWAY_ID,
      topics: CONTRACT_CALLED_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(CONTRACT_CALLED_DATA),
    });
    expect(called?.entryId).toBe("axelar-gateway-contract-called");
    expect(called?.name).toBe("bridge.message.sent");

    const approved = resolver.resolve({
      contractId: AXELAR_GATEWAY_ID,
      topics: MESSAGE_APPROVED_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(MESSAGE_APPROVED_DATA),
    });
    expect(approved?.entryId).toBe("axelar-gateway-message-approved");
    expect(approved?.name).toBe("bridge.message.approved");

    const executed = resolver.resolve({
      contractId: AXELAR_GATEWAY_ID,
      topics: MESSAGE_EXECUTED_TOPICS.map(resolvableTopicFromXdr),
      dataShape: sniffDataShape(MESSAGE_EXECUTED_DATA),
    });
    expect(executed?.entryId).toBe("axelar-gateway-message-executed");
    expect(executed?.name).toBe("bridge.message.delivered");
  });
});
