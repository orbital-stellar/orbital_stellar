import { describe, it, expect } from "vitest";
import { detectSepInterfaces } from "../src/interfaces.js";
import { loadBundledWellKnownSpecs } from "../src/BundledWellKnownClient.js";
import type { ContractSpec } from "../src/spec.js";

const usdc = [...loadBundledWellKnownSpecs().values()].find((s) =>
  s.name.includes("USD Coin"),
) as ContractSpec;

describe("detectSepInterfaces", () => {
  it("detects SEP-41 only on bundled specs that declare the whole interface", () => {
    for (const spec of loadBundledWellKnownSpecs().values()) {
      // The bundled native XLM wrapper spec declares no burn / burn_from.
      const expected = spec.name.startsWith("Native Asset Wrapper") ? [] : ["SEP-41"];
      expect(detectSepInterfaces(spec), spec.name).toEqual(expected);
    }
  });

  it("does not match when a required function is missing", () => {
    const spec = { ...usdc, functions: usdc.functions.filter((f) => f.name !== "burn_from") };
    expect(detectSepInterfaces(spec)).toEqual([]);
  });

  it("does not match a same-named function with different parameter types", () => {
    const spec = {
      ...usdc,
      functions: usdc.functions.map((f) =>
        f.name === "transfer"
          ? { ...f, params: [f.params[0]!, f.params[1]!, { name: "id", type: "u64" as const }] }
          : f,
      ),
    };
    expect(detectSepInterfaces(spec)).toEqual([]);
  });

  it("establishes nothing from a raw XDR spec or a missing one", () => {
    expect(detectSepInterfaces({ contractId: "C", entries: [] })).toEqual([]);
    expect(detectSepInterfaces(null)).toEqual([]);
  });
});
