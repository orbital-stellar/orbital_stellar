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
const FIXTURES_PATH = resolve(HERE, "fixtures/mainnet-events/layerzero-usdt0.json");

const USDT0_OFT_ID = "CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6";
const LZ_ENDPOINT_ID = "CCQLLRE5JBAWYCW3KTWOIWLMFDUOKROQVZNSALQMGOSXNW3ERUOWTZGK";

const usdt0Spec = JSON.parse(
  readFileSync(resolve(COMMUNITY_DIR, `${USDT0_OFT_ID}.json`), "utf-8"),
) as ContractSpec;

const endpointSpec = JSON.parse(
  readFileSync(resolve(COMMUNITY_DIR, `${LZ_ENDPOINT_ID}.json`), "utf-8"),
) as ContractSpec;

const fixtures = JSON.parse(readFileSync(FIXTURES_PATH, "utf-8")) as {
  oft_sent: RpcEventFixture;
  oft_received: RpcEventFixture;
  packet_verified: RpcEventFixture;
  packet_delivered: RpcEventFixture;
};

describe("mainnet LayerZero EndpointV2 and USDT0 OFT events", () => {
  it("decodes real USDT0 OFT oft_sent event", () => {
    const ev = fixtures.oft_sent;
    const decoded = decodeContractEvent(usdt0Spec, { topics: ev.topic, data: ev.value });
    expect("error" in decoded).toBe(false);
    expect(decoded).toMatchInlineSnapshot(`
      {
        "data": [
          {
            "key": "amount_received_ld",
            "value": "1500000",
          },
          {
            "key": "amount_sent_ld",
            "value": "1500000",
          },
        ],
        "functionName": "oft_sent",
        "topics": [
          "oft_sent",
          "819eb1d3243c7e4281053229fddc3a45922b7a3110ed9a24d5337b4687635328",
          30110,
          "GBLGCDLNVOCIBVT2GHRYBU3323CIFRVTKXM2KSMI2QVMBIJSPJVBLRUU",
        ],
      }
    `);
  });

  it("decodes real USDT0 OFT oft_received event", () => {
    const ev = fixtures.oft_received;
    const decoded = decodeContractEvent(usdt0Spec, { topics: ev.topic, data: ev.value });
    expect("error" in decoded).toBe(false);
    expect(decoded).toMatchInlineSnapshot(`
      {
        "data": [
          {
            "key": "amount_received_ld",
            "value": "3992000",
          },
        ],
        "functionName": "oft_received",
        "topics": [
          "oft_received",
          "7fbd2bd805ed3e814fbc266a01a5cfee7d91432371096a23f122a5b79e67b143",
          30110,
          "GBLGCDLNVOCIBVT2GHRYBU3323CIFRVTKXM2KSMI2QVMBIJSPJVBLRUU",
        ],
      }
    `);
  });

  it("decodes real LayerZero EndpointV2 packet_verified event", () => {
    const ev = fixtures.packet_verified;
    const decoded = decodeContractEvent(endpointSpec, { topics: ev.topic, data: ev.value });
    expect("error" in decoded).toBe(false);
    expect(decoded).toMatchInlineSnapshot(`
      {
        "data": [
          {
            "key": "payload_hash",
            "value": "90bd8a38413827aa7dc0a7078a1ac01bb2f8ef8b96e0d2be40507f29293c484a",
          },
        ],
        "functionName": "packet_verified",
        "topics": [
          "packet_verified",
          [
            {
              "key": "nonce",
              "value": "99",
            },
            {
              "key": "sender",
              "value": "00000000000000000000000014e4a1b13bf7f943c8ff7c51fb60fa964a298d92",
            },
            {
              "key": "src_eid",
              "value": 30110,
            },
          ],
          "CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6",
        ],
      }
    `);
  });

  it("decodes packet_verified origin topic as key/value pairs matching Origin struct fields", () => {
    const ev = fixtures.packet_verified;
    const decoded = decodeContractEvent(endpointSpec, {
      topics: ev.topic,
      data: ev.value,
    }) as DecodedEvent;
    expect("error" in decoded).toBe(false);

    const originType = endpointSpec.types?.["Origin"];
    expect(originType).toBeDefined();
    expect(originType?.kind).toBe("struct");

    const expectedFieldNames =
      originType?.kind === "struct" ? originType.fields.map((f) => f.name) : [];

    const originTopic = decoded.topics[1] as DecodedValueMap;
    expect(Array.isArray(originTopic)).toBe(true);
    expect(originTopic.map((entry) => entry.key)).toEqual(expectedFieldNames);
  });

  it("decodes real LayerZero EndpointV2 packet_delivered event", () => {
    const ev = fixtures.packet_delivered;
    const decoded = decodeContractEvent(endpointSpec, { topics: ev.topic, data: ev.value });
    expect("error" in decoded).toBe(false);
    expect(decoded).toMatchInlineSnapshot(`
      {
        "data": [],
        "functionName": "packet_delivered",
        "topics": [
          "packet_delivered",
          [
            {
              "key": "nonce",
              "value": "99",
            },
            {
              "key": "sender",
              "value": "00000000000000000000000014e4a1b13bf7f943c8ff7c51fb60fa964a298d92",
            },
            {
              "key": "src_eid",
              "value": 30110,
            },
          ],
          "CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6",
        ],
      }
    `);
  });
});
