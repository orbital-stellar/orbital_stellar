import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/args.js";
import { formatEvent } from "../src/format.js";

const ID = "CBGPM7FULEXM2WO4USIPC6XDJXKFUODU3EFAOVUZTJRAW4EJ2ZUA7PBJ";

describe("parseArgs", () => {
  it("defaults to testnet and ignores pnpm's separator", () => {
    expect(parseArgs(["--", ID])).toEqual({
      contractId: ID,
      network: "testnet",
      rpcUrl: "https://soroban-testnet.stellar.org",
      lookback: 0,
    });
  });

  it("reads every option", () => {
    expect(parseArgs([ID, "--network", "mainnet", "--lookback", "2000"])).toMatchObject({
      network: "mainnet",
      rpcUrl: "https://mainnet.sorobanrpc.com",
      lookback: 2000,
    });
  });

  it.each([[["nope"]], [[]], [[ID, "--wat", "1"]], [[ID, "--lookback"]]])("rejects %j", (argv) => {
    expect(() => parseArgs(argv)).toThrow();
  });
});

describe("formatEvent", () => {
  const event = { ledger: 5, txHash: "abcdef0123456789", topics: ["transfer!"], data: "raw!" };

  it("prints data when nothing was decoded", () => {
    expect(formatEvent(event)).toBe('ledger 5  tx abcdef01  transfer!  "raw!"');
  });

  it("prefers decodedData and prints BigInts", () => {
    expect(formatEvent({ ...event, decodedData: { amount: 10n } })).toContain('{"amount":"10"}');
  });
});

describe("formatEvent shapes", () => {
  it("reads the JSON ScVals pulse-core 0.2.0 leaves on raw", () => {
    const raw = { topicJson: [{ symbol: "fee" }, { address: "GABC" }], valueJson: { i128: "300" } };
    expect(formatEvent({ ledger: 7, raw })).toBe('ledger 7  tx --------  fee GABC  "300"');
  });

  it("decodes base64 XDR topics", () => {
    expect(formatEvent({ topics: ["AAAADwAAAAh0cmFuc2Zlcg=="] })).toContain("transfer");
  });
});

describe("formatEvent maps", () => {
  it("flattens JSON ScVal maps and vectors", () => {
    const valueJson = { map: [{ key: { symbol: "amounts" }, val: { vec: [{ i128: "1" }] } }] };
    expect(formatEvent({ raw: { valueJson } })).toContain('{"amounts":["1"]}');
  });
});
