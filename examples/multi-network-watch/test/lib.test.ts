import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { formatEvent, formatStatus, parseEnv } from "../src/lib.js";

const address = Keypair.random().publicKey();

describe("parseEnv", () => {
  it("splits comma-separated lists", () => {
    expect(parseEnv({ TESTNET_ADDRESSES: ` ${address}, ` })).toEqual({
      testnet: [address],
      mainnet: [],
    });
  });

  it("names the bad value", () => {
    expect(() => parseEnv({ MAINNET_ADDRESSES: "nope" })).toThrow(
      "MAINNET_ADDRESSES: invalid address nope",
    );
  });

  it("needs at least one address", () => {
    expect(() => parseEnv({})).toThrow("set TESTNET_ADDRESSES");
  });
});

describe("output", () => {
  it.each(["testnet", "mainnet"])("tags %s events", (network) => {
    expect(formatEvent({ type: "payment.received", network, amount: "5", asset: "XLM" })).toBe(
      `[${network}] payment.received 5 XLM`,
    );
  });

  it("summarises each network", () => {
    const up = { horizon: { running: true, reconnectAttempt: 0 } };
    const down = { horizon: { running: true, reconnectAttempt: 2 } };
    expect(formatStatus({ networks: { testnet: up, mainnet: down } })).toBe(
      "testnet: connected | mainnet: reconnecting",
    );
  });
});
