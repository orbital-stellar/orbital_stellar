/**
 * The verified Axelar Interchain Token Service (ITS) spec declares seven token
 * events (approve, transfer, burn, mint, clawback), but does NOT declare the
 * cross-chain events the contract actually emits on mainnet:
 * `interchain_transfer_sent` and `interchain_transfer_received`.
 *
 * `decodeContractEvent()` still decodes them structurally today (without field
 * names), because `_decode()` parses spec entries and then discards them. These
 * tests pin that current behavior so any future spec update or shift to
 * type-guided decoding shows up loudly here.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeContractEvent } from "../src/decode.js";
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
const FIXTURES_PATH = resolve(HERE, "fixtures/mainnet-events/axelar-its.json");

const AXELAR_ITS_ID = "CBDBMIOFHGWUFRYH3D3STI2DHBOWGDDBCRKQEUB4RGQEBVG74SEED6C6";

const axelarSpec = JSON.parse(
  readFileSync(resolve(COMMUNITY_DIR, `${AXELAR_ITS_ID}.json`), "utf-8"),
) as ContractSpec;

const emptyEntriesSpec: ContractSpec = {
  ...axelarSpec,
  xdrEntries: [],
};

const fixtures = JSON.parse(readFileSync(FIXTURES_PATH, "utf-8")) as {
  interchain_transfer_sent: RpcEventFixture;
  interchain_transfer_received: RpcEventFixture;
};

describe("mainnet Axelar ITS undeclared interchain_transfer events", () => {
  it("does not declare interchain_transfer_sent or interchain_transfer_received in the spec", () => {
    const eventNames = (axelarSpec.events ?? []).map((e) => e.name);
    expect(eventNames).not.toContain("interchain_transfer_sent");
    expect(eventNames).not.toContain("interchain_transfer_received");
  });

  it("structurally decodes real interchain_transfer_sent event identically with or without xdrEntries", () => {
    const ev = fixtures.interchain_transfer_sent;
    const withSpec = decodeContractEvent(axelarSpec, { topics: ev.topic, data: ev.value });
    const withoutEntries = decodeContractEvent(emptyEntriesSpec, {
      topics: ev.topic,
      data: ev.value,
    });

    expect("error" in withSpec).toBe(false);
    expect(withSpec).toEqual(withoutEntries);
    expect(withSpec).toMatchInlineSnapshot(`
      {
        "data": [
          null,
        ],
        "functionName": "interchain_transfer_sent",
        "topics": [
          "interchain_transfer_sent",
          "91e104d86483f05635e0dbb3a9016677e00a7504572ea1890ca478eb8750bcfe",
          "GANPXRG6EBBL3EEFDB7J7S23LVZO5I2EAT2IC6OYECO34QL45XU2VUP6",
          "xrpl",
          "724d336642664e6538346f767931446a736f5636367845586d61616276326f6f4a38",
          "116167857606",
        ],
      }
    `);
  });

  it("structurally decodes real interchain_transfer_received event identically with or without xdrEntries", () => {
    const ev = fixtures.interchain_transfer_received;
    const withSpec = decodeContractEvent(axelarSpec, { topics: ev.topic, data: ev.value });
    const withoutEntries = decodeContractEvent(emptyEntriesSpec, {
      topics: ev.topic,
      data: ev.value,
    });

    expect("error" in withSpec).toBe(false);
    expect(withSpec).toEqual(withoutEntries);
    expect(withSpec).toMatchInlineSnapshot(`
      {
        "data": [
          null,
        ],
        "functionName": "interchain_transfer_received",
        "topics": [
          "interchain_transfer_received",
          "hyperliquid",
          "b2d19ee93c217a03305d7286ca896a7132c2e23a36cae0b63539e308b7987810",
          "16a4e49030e2d07d1d58590533651b761841f316",
          "GCUIBOS2JPTJSJ3PFMXU4RD67PS5QT7FG3HSXHFZQGVNIYXPYODKRJ7S",
          "10000000000000000",
        ],
      }
    `);
  });
});
