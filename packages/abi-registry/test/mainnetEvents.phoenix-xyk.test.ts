/**
 * A Phoenix XYK pool emits one event per field, so a single swap is eight events and none of them
 * describes the whole trade. Both topics of each event are strings, and `resolvableTopicFromXdr()`
 * keeps only the type of a string, so no taxonomy entry can tell `sender` from `return_amount`.
 * The resolver never guesses, so these events stay unmapped.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeContractEvent } from "../src/decode.js";
import type { ContractSpec } from "../src/spec.js";
import { TaxonomyResolver, resolvableTopicFromXdr } from "../src/taxonomyResolver.js";
import { SEP41_TAXONOMY } from "../src/wellKnownTaxonomy.js";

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
const PHOENIX_XYK_ID = "CBHCRSVX3ZZ7EGTSYMKPEFGZNWRVCSESQR3UABET4MIW52N4EVU6BIZX";

const spec = JSON.parse(
  readFileSync(resolve(HERE, `../specs/community/${PHOENIX_XYK_ID}.json`), "utf-8"),
) as ContractSpec;

const { events } = JSON.parse(
  readFileSync(resolve(HERE, "fixtures/mainnet-events/phoenix-xyk.json"), "utf-8"),
) as {
  events: Record<"swap" | "provide_liquidity" | "withdraw_liquidity", RpcEventFixture[]>;
};

const allEvents = [...events.swap, ...events.provide_liquidity, ...events.withdraw_liquidity];

function decode(event: RpcEventFixture) {
  return decodeContractEvent(spec, {
    contractId: event.contractId,
    topics: event.topic,
    data: event.value,
  });
}

describe("mainnet Phoenix XYK events (#1502)", () => {
  it.each([
    ["swap", 8],
    ["provide_liquidity", 5],
    ["withdraw_liquidity", 4],
  ] as const)("one %s is %i consecutive pool events in one transaction", (action, count) => {
    const captured = events[action];
    expect(captured).toHaveLength(count);
    expect(new Set(captured.map((e) => e.txHash)).size).toBe(1);
    expect(new Set(captured.map((e) => e.contractId))).toEqual(new Set([PHOENIX_XYK_ID]));

    const ids = captured.map((e) => e.id.split("-"));
    expect(new Set(ids.map(([toid]) => toid)).size).toBe(1);
    const first = Number(ids[0]![1]);
    expect(ids.map(([, index]) => Number(index))).toEqual(captured.map((_, i) => first + i));
  });

  it("reduces both topics of every swap event to a string carrying its text", () => {
    for (const event of events.swap) {
      expect(event.topic.map(resolvableTopicFromXdr)).toEqual([
        { kind: "string", value: "swap" },
        { kind: "string", value: expect.any(String) },
      ]);
    }
  });

  it.each([
    ["without interfaces", undefined],
    ["with SEP-41 established", ["SEP-41"]],
  ])("resolves none of the 17 events %s", (_label, interfaces) => {
    const resolver = new TaxonomyResolver(SEP41_TAXONOMY);
    expect(allEvents).toHaveLength(17);

    for (const event of allEvents) {
      expect(
        resolver.resolve({
          contractId: event.contractId,
          topics: event.topic.map(resolvableTopicFromXdr),
          dataShape: "scalar",
          network: "mainnet",
          interfaces,
        }),
      ).toBeNull();
    }
  });

  it("still decodes the field name of each swap event", () => {
    expect(events.swap.map(decode)).toMatchInlineSnapshot(`
      [
        {
          "data": "CA4ICH4CKVQR66AC4WOG6N6AMKOCKXWSICC6HV3ULU7AS2IPHVTHRGQ2",
          "functionName": "swap",
          "topics": [
            "swap",
            "sender",
          ],
        },
        {
          "data": "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
          "functionName": "swap",
          "topics": [
            "swap",
            "sell_token",
          ],
        },
        {
          "data": "92547145",
          "functionName": "swap",
          "topics": [
            "swap",
            "offer_amount",
          ],
        },
        {
          "data": "92547145",
          "functionName": "swap",
          "topics": [
            "swap",
            "actual received amount",
          ],
        },
        {
          "data": "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
          "functionName": "swap",
          "topics": [
            "swap",
            "buy_token",
          ],
        },
        {
          "data": "11526180",
          "functionName": "swap",
          "topics": [
            "swap",
            "return_amount",
          ],
        },
        {
          "data": "8787",
          "functionName": "swap",
          "topics": [
            "swap",
            "spread_amount",
          ],
        },
        {
          "data": "0",
          "functionName": "swap",
          "topics": [
            "swap",
            "referral_fee_amount",
          ],
        },
      ]
    `);
  });

  it("still decodes the field name of each liquidity event", () => {
    const topics = [...events.provide_liquidity, ...events.withdraw_liquidity].map((event) => {
      const decoded = decode(event);
      return "error" in decoded ? decoded : decoded.topics;
    });
    expect(topics).toMatchInlineSnapshot(`
      [
        [
          "provide_liquidity",
          "sender",
        ],
        [
          "provide_liquidity",
          "token_a",
        ],
        [
          "provide_liquidity",
          "token_a-amount",
        ],
        [
          "provide_liquidity",
          "token_b",
        ],
        [
          "provide_liquidity",
          "token_b-amount",
        ],
        [
          "withdraw_liquidity",
          "sender",
        ],
        [
          "withdraw_liquidity",
          "shares_amount",
        ],
        [
          "withdraw_liquidity",
          "return_amount_a",
        ],
        [
          "withdraw_liquidity",
          "return_amount_b",
        ],
      ]
    `);
  });
});
