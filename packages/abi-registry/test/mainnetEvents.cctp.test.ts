import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeContractEvent } from "../src/decode.js";
import type { DecodedEvent, DecodedValueMap } from "../src/decode.js";
import type { ContractSpec } from "../src/spec.js";

interface RpcEventFixture {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  contractId: string;
  topic: string[];
  value: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const COMMUNITY_DIR = resolve(HERE, "../specs/community");
const FIXTURES_PATH = resolve(HERE, "fixtures/mainnet-events/cctp.json");

const MESSAGE_TRANSMITTER_ID = "CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV";
const TOKEN_MESSENGER_ID = "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL";

const transmitterSpec = JSON.parse(
  readFileSync(resolve(COMMUNITY_DIR, `${MESSAGE_TRANSMITTER_ID}.json`), "utf-8"),
) as ContractSpec;

const messengerSpec = JSON.parse(
  readFileSync(resolve(COMMUNITY_DIR, `${TOKEN_MESSENGER_ID}.json`), "utf-8"),
) as ContractSpec;

const fixtureFile = JSON.parse(readFileSync(FIXTURES_PATH, "utf-8")) as {
  source: { rpcUrl: string; capturedAt: string };
  events: {
    message_sent: RpcEventFixture;
    deposit_for_burn: RpcEventFixture;
    mint_and_withdraw: RpcEventFixture;
    message_received: RpcEventFixture;
  };
};

describe("mainnet Circle CCTP events (#1499)", () => {
  it("decodes real message_sent event", () => {
    const ev = fixtureFile.events.message_sent;
    const decoded = decodeContractEvent(transmitterSpec, {
      contractId: ev.contractId,
      topics: ev.topic,
      data: ev.value,
    });
    expect("error" in decoded).toBe(false);
    expect((decoded as DecodedEvent).functionName).toBe("message_sent");
    expect(decoded).toMatchInlineSnapshot(`
      {
        "data": [
          {
            "key": "message",
            "value": "000000010000001b00000006000000000000000000000000000000000000000000000000000000000000000009a3773ffd1ff361f8315d629adf17d3e4730fd00a6900715431ed4b142aded200000000000000000000000028b5a0e9c621a5badaa536219b3a228c8168cf5d0000000000000000000000000000000000000000000000000000000000000000000007d00000000000000001adefce59aee52968f76061d494c2525b75659fa4296a65f499ef29e56477e496000000000000000000000000dc35c393dc27b5b14a07c11029467f27b5e2a50b00000000000000000000000000000000000000000000000000000000004a01504d834ed116fa2bf775be76578206d981fb7a2000438ca73e23fc0a585513734b000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
          },
        ],
        "functionName": "message_sent",
        "topics": [
          "message_sent",
        ],
      }
    `);
  });

  it("decodes real deposit_for_burn event with decimal string amount", () => {
    const ev = fixtureFile.events.deposit_for_burn;
    const decoded = decodeContractEvent(messengerSpec, {
      contractId: ev.contractId,
      topics: ev.topic,
      data: ev.value,
    });
    expect("error" in decoded).toBe(false);
    const ok = decoded as DecodedEvent;
    expect(ok.functionName).toBe("deposit_for_burn");
    const dataMap = ok.data as DecodedValueMap;
    const amount = dataMap.find((e) => e.key === "amount")?.value;
    expect(typeof amount).toBe("string");
    expect(amount).toMatch(/^\d+$/);
    expect(decoded).toMatchInlineSnapshot(`
      {
        "data": [
          {
            "key": "amount",
            "value": "100",
          },
          {
            "key": "destination_caller",
            "value": "0000000000000000000000000000000000000000000000000000000000000000",
          },
          {
            "key": "destination_domain",
            "value": 5,
          },
          {
            "key": "destination_token_messenger",
            "value": "a65fc81d0fefa8860cb3b83f089b0224be8a6687b7ae49f594c0b9b4d7e93893",
          },
          {
            "key": "hook_data",
            "value": "",
          },
          {
            "key": "max_fee",
            "value": "0",
          },
          {
            "key": "mint_recipient",
            "value": "57b85c6bc4c64f5a49bdafbac590943b5e72dab8a7bf875d9c7dcec85314186b",
          },
        ],
        "functionName": "deposit_for_burn",
        "topics": [
          "deposit_for_burn",
          "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
          "GBDGF5UGHHRMUKC5O6QRDZNSQ33UIWZBU7WWXXSZD33EDH53345MEHXK",
          2000,
        ],
      }
    `);
  });

  it("decodes real mint_and_withdraw event with decimal string amount", () => {
    const ev = fixtureFile.events.mint_and_withdraw;
    const decoded = decodeContractEvent(messengerSpec, {
      contractId: ev.contractId,
      topics: ev.topic,
      data: ev.value,
    });
    expect("error" in decoded).toBe(false);
    const ok = decoded as DecodedEvent;
    expect(ok.functionName).toBe("mint_and_withdraw");
    const dataMap = ok.data as DecodedValueMap;
    const amount = dataMap.find((e) => e.key === "amount")?.value;
    expect(typeof amount).toBe("string");
    expect(amount).toMatch(/^\d+$/);
    expect(decoded).toMatchInlineSnapshot(`
      {
        "data": [
          {
            "key": "amount",
            "value": "100",
          },
          {
            "key": "fee_collected",
            "value": "0",
          },
        ],
        "functionName": "mint_and_withdraw",
        "topics": [
          "mint_and_withdraw",
          "CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T",
          "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
        ],
      }
    `);
  });

  it("decodes real message_received event", () => {
    const ev = fixtureFile.events.message_received;
    const decoded = decodeContractEvent(transmitterSpec, {
      contractId: ev.contractId,
      topics: ev.topic,
      data: ev.value,
    });
    expect("error" in decoded).toBe(false);
    expect((decoded as DecodedEvent).functionName).toBe("message_received");
    expect(decoded).toMatchInlineSnapshot(`
      {
        "data": [
          {
            "key": "message_body",
            "value": "00000001000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda0291372bd20ff2f8281801bb05b7c29179026933256fabafeb13e94efd8ddbcfcf291000000000000000000000000000000000000000000000000000000000024a0380000000000000000000000004b91ef41d7aa3763792241b398a56aa536a52daf000000000000000000000000000000000000000000000000000000000000017600000000000000000000000000000000000000000000000000000000000001380000000000000000000000000000000000000000000000000000000003ee9967000000000000000000000000000000000000000000000000000000000000003847415a5a4a5452583634474b354b58494b4442494855595a4b595041434642504d44374f54364a4a4f4d414655594648434c515a49375732",
          },
          {
            "key": "sender",
            "value": "00000000000000000000000028b5a0e9c621a5badaa536219b3a228c8168cf5d",
          },
          {
            "key": "source_domain",
            "value": 6,
          },
        ],
        "functionName": "message_received",
        "topics": [
          "message_received",
          "CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T",
          "9fbbcbdec7060452751cd885d8be5fd93126b0bd8765b68c3e460658ec40c435",
          1000,
        ],
      }
    `);
  });

  it("returns { error } when decoding deposit_for_burn against the MessageTransmitter spec (contract ID mismatch)", () => {
    const ev = fixtureFile.events.deposit_for_burn;
    const decoded = decodeContractEvent(transmitterSpec, {
      contractId: ev.contractId,
      topics: ev.topic,
      data: ev.value,
    });
    expect("error" in decoded).toBe(true);
  });
});
