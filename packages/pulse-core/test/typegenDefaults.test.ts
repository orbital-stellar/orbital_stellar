import { describe, expect, it } from "vitest";
import { resolveTypegenTarget } from "../src/typegenDefaults.js";

const testnetRegistryContractId = "CTESTNETREGISTRY";

describe("resolveTypegenTarget (#1569)", () => {
  it.each([
    ["testnet", "https://soroban-testnet.stellar.org", testnetRegistryContractId],
    ["mainnet", "https://mainnet.sorobanrpc.com", undefined],
    ["futurenet", "https://rpc-futurenet.stellar.org", undefined],
  ] as const)("uses %s defaults", (network, rpcUrl, registryContractId) => {
    expect(resolveTypegenTarget({ network, testnetRegistryContractId })).toEqual({
      rpcUrl,
      registryContractId,
    });
  });

  it("prefers explicit values on any network", () => {
    expect(
      resolveTypegenTarget({
        network: "mainnet",
        rpcUrl: "https://rpc.example.org",
        registryContractId: "CMINE",
        testnetRegistryContractId,
      }),
    ).toEqual({ rpcUrl: "https://rpc.example.org", registryContractId: "CMINE" });
  });
});
