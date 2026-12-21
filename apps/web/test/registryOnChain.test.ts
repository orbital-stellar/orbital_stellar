import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContractSpec, SpecRecord } from "@orbital-stellar/abi-registry";

const g = globalThis as typeof globalThis & {
  __orbitalOnChainRegistry?: unknown;
  __orbitalLastGoodSpecs?: unknown;
};

function makeSpec(contractId: string, name: string): ContractSpec {
  return {
    version: "1.0.0",
    name,
    contractId,
    network: "testnet",
    functions: [],
    events: [],
    types: {},
    xdrEntries: [],
  };
}

function makeRecord(version: string, ledger: number): SpecRecord {
  return {
    version,
    publisher: "GPUB",
    specHash: "hash-" + version,
    pointer: "https://example.org/spec.json",
    publishedLedger: ledger,
  } as unknown as SpecRecord;
}

describe("lib/registry.ts - getOnChainSpecs & getOnChainContractDetail (#1542)", () => {
  beforeEach(() => {
    delete g.__orbitalOnChainRegistry;
    delete g.__orbitalLastGoodSpecs;
    vi.resetModules();
  });

  afterEach(() => {
    delete g.__orbitalOnChainRegistry;
    delete g.__orbitalLastGoodSpecs;
    vi.doUnmock("@orbital-stellar/abi-registry");
  });

  describe("when registry constants are not configured", () => {
    it("getOnChainSpecs returns configured: false and getOnChainContractDetail returns unavailable", async () => {
      vi.doMock("@orbital-stellar/abi-registry", async (importOriginal) => {
        const orig = await importOriginal<typeof import("@orbital-stellar/abi-registry")>();
        return {
          ...orig,
          ORBITAL_REGISTRY_TESTNET_CONTRACT_ID: "",
          ORBITAL_REGISTRY_PUBLISHER_ADDRESS: "",
        };
      });

      const { getOnChainSpecs, getOnChainContractDetail } = await import("@/lib/registry");

      expect(await getOnChainSpecs()).toEqual({
        specs: [],
        failures: [],
        configured: false,
      });

      expect(await getOnChainContractDetail("CANY")).toEqual({
        found: false,
        reason: "unavailable",
        error: "No registry contract configured.",
      });
    });
  });

  describe("when registry is configured", () => {
    it("getOnChainSpecs sorts resolved specs by name, attaches last record, and skips null specs", async () => {
      const { getOnChainSpecs } = await import("@/lib/registry");
      const mockClient = {
        getSpec: vi.fn(async (id: string) => {
          // Return null for one id (skipped, not a failure), and unsorted names for others
          if (id.endsWith("75")) return null;
          return makeSpec(id, `Name-${id.slice(-4)}`);
        }),
        getRecords: vi.fn(async (id: string) => [
          makeRecord("1.0.0", 100),
          makeRecord("2.0.0", 200),
        ]),
      };
      g.__orbitalOnChainRegistry = mockClient;

      const res = await getOnChainSpecs();

      expect(res.configured).toBe(true);
      expect(res.failures).toEqual([]);
      expect(res.staleAsOf).toBeUndefined();
      expect(res.specs.length).toBeGreaterThan(0);

      const names = res.specs.map((s) => s.spec.name);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      for (const s of res.specs) {
        expect(s.record?.version).toBe("2.0.0");
      }
    });

    it("getOnChainSpecs records thrown errors with cause code/message/errors[] in failures", async () => {
      const { getOnChainSpecs } = await import("@/lib/registry");
      let first = true;
      const mockClient = {
        getSpec: vi.fn(async (id: string) => {
          if (first) {
            first = false;
            const err = new Error("fetch failed") as Error & { cause?: unknown };
            err.cause = {
              code: "ETIMEDOUT",
              message: "connect timed out",
              errors: [new Error("socket 1"), new Error("socket 2")],
            };
            throw err;
          }
          return makeSpec(id, `Spec-${id.slice(-4)}`);
        }),
        getRecords: vi.fn(async () => [makeRecord("1.0.0", 10)]),
      };
      g.__orbitalOnChainRegistry = mockClient;

      const res = await getOnChainSpecs();

      expect(res.configured).toBe(true);
      expect(res.failures).toHaveLength(1);
      expect(res.failures[0]!.reason).toContain("fetch failed");
      expect(res.failures[0]!.reason).toContain("ETIMEDOUT");
      expect(res.failures[0]!.reason).toContain("connect timed out");
      expect(res.failures[0]!.reason).toContain("socket 1; socket 2");
    });

    it("getOnChainSpecs serves last good specs with staleAsOf when all ids fail after a prior success", async () => {
      const { getOnChainSpecs } = await import("@/lib/registry");
      const okClient = {
        getSpec: vi.fn(async (id: string) => makeSpec(id, `Spec-${id.slice(-4)}`)),
        getRecords: vi.fn(async () => [makeRecord("1.0.0", 10)]),
      };
      g.__orbitalOnChainRegistry = okClient;

      const first = await getOnChainSpecs();
      expect(first.specs.length).toBeGreaterThan(0);
      expect(first.staleAsOf).toBeUndefined();

      const failingClient = {
        getSpec: vi.fn(async () => {
          throw new Error("RPC down");
        }),
        getRecords: vi.fn(),
      };
      g.__orbitalOnChainRegistry = failingClient;

      const second = await getOnChainSpecs();
      expect(second.configured).toBe(true);
      expect(second.specs).toEqual(first.specs);
      expect(second.failures.length).toBeGreaterThan(0);
      expect(typeof second.staleAsOf).toBe("number");
    });

    it("getOnChainSpecs returns empty specs with no staleAsOf when all ids fail with no prior success", async () => {
      const { getOnChainSpecs } = await import("@/lib/registry");
      g.__orbitalOnChainRegistry = {
        getSpec: vi.fn(async () => {
          throw new Error("RPC unreachable");
        }),
        getRecords: vi.fn(),
      };

      const res = await getOnChainSpecs();
      expect(res.configured).toBe(true);
      expect(res.specs).toEqual([]);
      expect(res.failures.length).toBeGreaterThan(0);
      expect(res.staleAsOf).toBeUndefined();
    });

    it("getOnChainContractDetail handles not_registered, found, and thrown error with cause", async () => {
      const { getOnChainContractDetail } = await import("@/lib/registry");

      // getSpec returns null -> not_registered
      g.__orbitalOnChainRegistry = {
        getSpec: vi.fn(async () => null),
        getRecords: vi.fn(async () => []),
      };
      const rNull = await getOnChainContractDetail("C1");
      expect(rNull.found).toBe(false);
      if (!rNull.found) expect(rNull.reason).toBe("not_registered");

      // getSpec present but records empty -> not_registered
      g.__orbitalOnChainRegistry = {
        getSpec: vi.fn(async (id: string) => makeSpec(id, "EmptyRecs")),
        getRecords: vi.fn(async () => []),
      };
      const rEmpty = await getOnChainContractDetail("C2");
      expect(rEmpty.found).toBe(false);
      if (!rEmpty.found) expect(rEmpty.reason).toBe("not_registered");

      // found
      const rec = makeRecord("1.0.0", 42);
      g.__orbitalOnChainRegistry = {
        getSpec: vi.fn(async (id: string) => makeSpec(id, "FoundSpec")),
        getRecords: vi.fn(async () => [rec]),
      };
      const rFound = await getOnChainContractDetail("C3");
      expect(rFound.found).toBe(true);
      if (rFound.found) {
        expect(rFound.spec.name).toBe("FoundSpec");
        expect(rFound.records).toEqual([rec]);
        expect(typeof rFound.fetchedAt).toBe("number");
      }

      // thrown error with cause -> unavailable with cause detail
      g.__orbitalOnChainRegistry = {
        getSpec: vi.fn(async () => {
          const err = new Error("fetch failed") as Error & { cause?: unknown };
          err.cause = { code: "ECONNREFUSED", message: "connection refused" };
          throw err;
        }),
        getRecords: vi.fn(async () => []),
      };
      const rErr = await getOnChainContractDetail("C4");
      expect(rErr.found).toBe(false);
      if (!rErr.found && rErr.reason === "unavailable") {
        expect(rErr.error).toContain("fetch failed");
        expect(rErr.error).toContain("ECONNREFUSED");
        expect(rErr.error).toContain("connection refused");
      }
    });
  });
});
