import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { xdr } from "@stellar/stellar-sdk";
import {
  SEP41_TAXONOMY,
  TaxonomyResolver,
  projectTaxonomyParameters,
  resolvableTopicFromXdr,
  validateTaxonomyEntry,
} from "../src/index.js";
import type { ContractSpec } from "../src/spec.js";
import type { TaxonomyEntry } from "../src/taxonomy.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const TOKEN_MESSENGER_MINTER_ID = "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL";
const MESSAGE_TRANSMITTER_ID = "CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV";

const entries = JSON.parse(
  readFileSync(resolve(HERE, "../taxonomy/community/cctp-token-messenger-minter.json"), "utf-8"),
) as TaxonomyEntry[];
const spec = JSON.parse(
  readFileSync(resolve(HERE, `../specs/community/${TOKEN_MESSENGER_MINTER_ID}.json`), "utf-8"),
) as ContractSpec;

type RawEvent = { topics: string[]; data: string };

// Real mainnet deposit_for_burn (tx bbee781a8002665978c691a9ec684a5789beed5339004a3c63dce4029b1d0953)
const DEPOSIT_FOR_BURN: RawEvent = {
  topics: [
    "AAAADwAAABBkZXBvc2l0X2Zvcl9idXJu",
    "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
    "AAAAEgAAAAAAAAAATYNO0Rb6K/d1vnZXggbZgft6IABDjKc+I/wKWFUTc0s=",
    "AAAAAwAAB9A=",
  ],
  data: "AAAAEQAAAAEAAAAHAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAAApgQAAAAADwAAABJkZXN0aW5hdGlvbl9jYWxsZXIAAAAAAA0AAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAAAAEmRlc3RpbmF0aW9uX2RvbWFpbgAAAAAAAwAAAAYAAAAPAAAAG2Rlc3RpbmF0aW9uX3Rva2VuX21lc3NlbmdlcgAAAAANAAAAIAAAAAAAAAAAAAAAACi1oOnGIaW62qU2IZs6IoyBaM9dAAAADwAAAAlob29rX2RhdGEAAAAAAAANAAAAAAAAAA8AAAAHbWF4X2ZlZQAAAAAKAAAAAAAAAAAAAAAAAAAAAAAAAA8AAAAObWludF9yZWNpcGllbnQAAAAAAA0AAAAgAAAAAAAAAAAAAAAA3DXDk9wntbFKB8EQKUZ/J7XipQs=",
};

// Real mainnet mint_and_withdraw (tx b1680c7483b4445c8106f5f3d53ac1d1dcea09bc2ae4cdaef18548e22bbd245d)
const MINT_AND_WITHDRAW: RawEvent = {
  topics: [
    "AAAADwAAABFtaW50X2FuZF93aXRoZHJhdwAAAA==",
    "AAAAEgAAAAFyvSD/L4KBgBuwW3wpF5AmkzJW+rr+sT6U79jdvPzykQ==",
    "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==",
  ],
  data: "AAAAEQAAAAEAAAACAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAABYujEAAAADwAAAA1mZWVfY29sbGVjdGVkAAAAAAAACgAAAAAAAAAAAAAAAAAAC9A=",
};

// Real mainnet admin_changed (tx ec5b5bb50d34ef40675a58ed7a39c56f5cdfa262ce17d3074c92b85f29f0e362)
const ADMIN_CHANGED: RawEvent = {
  topics: ["AAAADwAAAA1hZG1pbl9jaGFuZ2VkAAAA"],
  data: "AAAAEQAAAAEAAAACAAAADwAAAAluZXdfYWRtaW4AAAAAAAASAAAAAAAAAAC8xhLeF5/OQjNgnK4pItnFxfht5Gfrk/bDZVpBNjNzJwAAAA8AAAAJb2xkX2FkbWluAAAAAAAAEgAAAAAAAAAAkdpJia/rUGphlYFb2HbNCnrcKE4ZBw6uqQ73rz/g4S0=",
};

// SYNTHETIC min_fee_set, built from the spec's MinFeeSet event: no mainnet emission was found.
const SYNTHETIC_MIN_FEE_SET: RawEvent = {
  topics: [xdr.ScVal.scvSymbol("min_fee_set").toXDR("base64"), DEPOSIT_FOR_BURN.topics[1]!],
  data: xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("min_fee"),
      val: xdr.ScVal.scvI128(
        new xdr.Int128Parts({ hi: xdr.Int64.fromString("0"), lo: xdr.Uint64.fromString("1") }),
      ),
    }),
  ]).toXDR("base64"),
};

function sniffDataShape(dataXdr: string): "void" | "scalar" | "map" | "vec" {
  switch (xdr.ScVal.fromXDR(dataXdr, "base64").switch().name) {
    case "scvVoid":
      return "void";
    case "scvMap":
      return "map";
    case "scvVec":
      return "vec";
    default:
      return "scalar";
  }
}

const resolver = new TaxonomyResolver([...SEP41_TAXONOMY, ...entries]);

function resolveEvent(event: RawEvent, contractId = TOKEN_MESSENGER_MINTER_ID) {
  return resolver.resolve({
    contractId,
    topics: event.topics.map(resolvableTopicFromXdr),
    dataShape: sniffDataShape(event.data),
  });
}

function entryById(id: string): TaxonomyEntry {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no entry ${id}`);
  return entry;
}

const SPEC_TYPES: Record<string, string> = {
  scSpecTypeAddress: "address",
  scSpecTypeU32: "u32",
  scSpecTypeI128: "i128",
  scSpecTypeBytes: "bytes",
  scSpecTypeBytesN: "bytes",
};

/** An event's topics and data fields, as the spec's embedded SEP-48 definition lists them. */
function specEvent(symbol: string) {
  const event = (spec.xdrEntries ?? [])
    .map((entry) => xdr.ScSpecEntry.fromXDR(entry, "base64"))
    .filter((entry) => entry.switch().name === "scSpecEntryEventV0")
    .map((entry) => entry.eventV0())
    .find((e) => e.prefixTopics().map(String).join() === symbol);
  if (!event) throw new Error(`no spec event ${symbol}`);

  const fields = (location: string) =>
    event
      .params()
      .filter((p) => p.location().name === location)
      .map((p) => ({ name: p.name().toString(), type: SPEC_TYPES[p.type().switch().name] }));
  return {
    topics: fields("scSpecEventParamLocationTopicList"),
    data: fields("scSpecEventParamLocationData"),
    dataFormat: event.dataFormat().name,
  };
}

describe("taxonomy/community/cctp-token-messenger-minter.json", () => {
  it("validates every entry", () => {
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(validateTaxonomyEntry(entry)).toEqual({ valid: true });
    }
  });

  it.each([
    ["cctp-deposit-for-burn", "deposit_for_burn"],
    ["cctp-mint-and-withdraw", "mint_and_withdraw"],
  ])("%s has the topics and data fields the spec lists", (id, symbol) => {
    const entry = entryById(id);
    const expected = specEvent(symbol);

    expect(entry.match.topics.map((t) => (t.kind === "symbol" ? t.symbol : t.type))).toEqual([
      symbol,
      ...expected.topics.map((t) => t.type),
    ]);
    expect(expected.dataFormat).toBe("scSpecEventDataFormatMap");
    expect(entry.match.dataShape).toBe("map");

    const projected = Object.values(entry.parameters ?? {}).flatMap((p) =>
      p.from === "data" ? [{ name: p.path, type: p.type }] : [],
    );
    expect(projected).toHaveLength(expected.data.length);
    expect(projected).toEqual(expect.arrayContaining(expected.data));
  });

  it("resolves a real deposit_for_burn to bridge.transfer.sent", () => {
    expect(resolveEvent(DEPOSIT_FOR_BURN)).toMatchObject({
      entryId: "cctp-deposit-for-burn",
      name: "bridge.transfer.sent",
    });
    expect(projectTaxonomyParameters(entryById("cctp-deposit-for-burn"), DEPOSIT_FOR_BURN))
      .toMatchInlineSnapshot(`
      {
        "values": {
          "account": "GBGYGTWRC35CX53VXZ3FPAQG3GA7W6RAABBYZJZ6EP6AUWCVCNZUWYJJ",
          "amount": "10880000",
          "destination_caller": "0000000000000000000000000000000000000000000000000000000000000000",
          "destination_domain": 6,
          "destination_token_messenger": "00000000000000000000000028b5a0e9c621a5badaa536219b3a228c8168cf5d",
          "hook_data": "",
          "max_fee": "0",
          "min_finality_threshold": 2000,
          "mint_recipient": "000000000000000000000000dc35c393dc27b5b14a07c11029467f27b5e2a50b",
          "token": "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
        },
      }
    `);
  });

  it("resolves a real mint_and_withdraw to bridge.transfer.received", () => {
    expect(resolveEvent(MINT_AND_WITHDRAW)).toMatchObject({
      entryId: "cctp-mint-and-withdraw",
      name: "bridge.transfer.received",
    });
    expect(projectTaxonomyParameters(entryById("cctp-mint-and-withdraw"), MINT_AND_WITHDRAW))
      .toMatchInlineSnapshot(`
      {
        "values": {
          "account": "CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T",
          "amount": "23259332",
          "fee_collected": "3024",
          "token": "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
        },
      }
    `);
  });

  it.each([
    ["a real admin_changed", ADMIN_CHANGED],
    ["a synthetic min_fee_set", SYNTHETIC_MIN_FEE_SET],
  ])("resolves %s from the same contract to null", (_label, event) => {
    expect(resolveEvent(event)).toBeNull();
  });

  it("does not match the same events on another contract", () => {
    expect(resolveEvent(DEPOSIT_FOR_BURN, MESSAGE_TRANSMITTER_ID)).toBeNull();
    expect(resolveEvent(MINT_AND_WITHDRAW, MESSAGE_TRANSMITTER_ID)).toBeNull();
  });
});
