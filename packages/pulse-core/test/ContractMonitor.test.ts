import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Address, Contract, StrKey, xdr } from "@stellar/stellar-sdk";
import { ContractMonitor } from "../src/ContractMonitor.js";
import type { ContractMonitorServer } from "../src/ContractMonitor.js";
import type { ContractLifecycleEvent } from "../src/index.js";

const wasm = (name: string): Buffer =>
  readFileSync(new URL(`../../abi-registry/test/fixtures/${name}.wasm`, import.meta.url));
const sha256 = (data: Buffer): Buffer => createHash("sha256").update(data).digest();
const contractId = (seed: number): string => StrKey.encodeContract(Buffer.alloc(32, seed));

const EMITTER = wasm("demo-emitter");
const REGISTRY = wasm("registry");
const [A, B, C, OWNER] = [1, 2, 3, 9].map(contractId) as [string, string, string, string];
const FAR = 1_000_000;

/** Ledger state behind the RPC methods the monitor reads, using real XDR. */
class FakeLedger implements ContractMonitorServer {
  sequence = 1000;
  failure?: Error;
  requests: number[] = [];
  private entries = new Map<string, { data: xdr.LedgerEntryData; liveUntil: number }>();
  private code = new Map<string, Buffer>();

  upload(bytes: Buffer, liveUntil = FAR): Buffer {
    const hash = sha256(bytes);
    this.code.set(hash.toString("hex"), bytes);
    const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash }));
    const data = xdr.LedgerEntryData.contractCode(
      new xdr.ContractCodeEntry({
        ext: new xdr.ContractCodeEntryExt(0),
        hash,
        code: Buffer.alloc(0),
      }),
    );
    this.entries.set(key.toXDR("base64"), { data, liveUntil });
    return hash;
  }

  deploy(id: string, executable: xdr.ContractExecutable, liveUntil = FAR): void {
    const val = xdr.ScVal.scvContractInstance(
      new xdr.ScContractInstance({ executable, storage: null }),
    );
    this.putData(new Contract(id).getFootprint(), id, val, liveUntil);
  }

  setTag(owner: string, tag: string, hash: Buffer, liveUntil = FAR): void {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(owner).toScAddress(),
        key: xdr.ScVal.scvExecutableTag(tag),
        durability: xdr.ContractDataDurability.persistent(),
      }),
    );
    this.putData(key, owner, xdr.ScVal.scvBytes(hash), liveUntil);
  }

  private putData(key: xdr.LedgerKey, id: string, val: xdr.ScVal, liveUntil: number): void {
    const data = xdr.LedgerEntryData.contractData(
      new xdr.ContractDataEntry({
        ext: new xdr.ExtensionPoint(0),
        contract: new Address(id).toScAddress(),
        key: key.contractData().key(),
        durability: xdr.ContractDataDurability.persistent(),
        val,
      }),
    );
    this.entries.set(key.toXDR("base64"), { data, liveUntil });
  }

  dropCode(hash: Buffer): void {
    this.code.delete(hash.toString("hex"));
  }

  getLedgerEntries: ContractMonitorServer["getLedgerEntries"] = async (...keys) => {
    if (this.failure) throw this.failure;
    this.requests.push(keys.length);
    return {
      latestLedger: this.sequence,
      entries: keys.flatMap((key) => {
        const found = this.entries.get(key.toXDR("base64"));
        return found ? [{ key, val: found.data, liveUntilLedgerSeq: found.liveUntil }] : [];
      }),
    };
  };

  getContractWasmByHash: ContractMonitorServer["getContractWasmByHash"] = async (hash) => {
    const bytes = this.code.get(hash.toString());
    if (!bytes) throw new Error(`no code for ${hash.toString()}`);
    return bytes;
  };
}

const runs = (hash: Buffer): xdr.ContractExecutable =>
  xdr.ContractExecutable.contractExecutableWasm(hash);
const shares = (owner: string, tag: string): xdr.ContractExecutable =>
  xdr.ContractExecutable.contractExecutableExternalRef(
    new xdr.ContractExecutableExternalRef({
      executableOwner: new Address(owner).toScAddress(),
      tag,
    }),
  );

describe("ContractMonitor", () => {
  let ledger: FakeLedger;
  let errors: Error[];
  let monitor: ContractMonitor;
  let events: ContractLifecycleEvent[];

  beforeEach(() => {
    ledger = new FakeLedger();
    errors = [];
    events = [];
    monitor = new ContractMonitor({
      rpcUrl: "https://rpc.example.com",
      server: ledger,
      expiringWithinLedgers: 100,
      pollIntervalMs: 1000,
      onError: (error) => errors.push(error),
    });
    monitor.all.on("*", (event) => events.push(event as ContractLifecycleEvent));
  });

  afterEach(() => {
    monitor.stop();
    vi.useRealTimers();
  });

  describe("upgrades", () => {
    it("treats the first poll as the baseline", async () => {
      ledger.deploy(A, runs(ledger.upload(EMITTER)));
      monitor.watch(A);
      await monitor.poll();
      expect(events).toEqual([]);
      expect(monitor.health(A)).toMatchObject({
        status: "live",
        wasmHash: sha256(EMITTER).toString("hex"),
      });
    });

    it("reports a direct upgrade with its impact, once", async () => {
      ledger.deploy(A, runs(ledger.upload(EMITTER)));
      const own: string[] = [];
      monitor.watch(A).on("contract.upgraded", (event) => own.push(event.impact));
      await monitor.poll();

      ledger.deploy(A, runs(ledger.upload(REGISTRY)));
      await monitor.poll();
      await monitor.poll();

      expect(own).toEqual(["breaking"]);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "contract.upgraded",
        contractId: A,
        previousWasmHash: sha256(EMITTER).toString("hex"),
        wasmHash: sha256(REGISTRY).toString("hex"),
        impact: "breaking",
      });
      expect(events[0]).not.toHaveProperty("externalRef");
    });

    it("reports every contract sharing code when the owner updates it (CAP-85)", async () => {
      ledger.setTag(OWNER, "vault", ledger.upload(EMITTER));
      for (const id of [A, B, C]) {
        ledger.deploy(id, shares(OWNER, "vault"));
        monitor.watch(id);
      }
      await monitor.poll();

      // One write to the owner. No watched contract's own entry changes.
      ledger.setTag(OWNER, "vault", ledger.upload(REGISTRY));
      await monitor.poll();

      expect(events.map((e) => e.contractId).sort()).toEqual([A, B, C].sort());
      for (const event of events) {
        expect(event).toMatchObject({
          type: "contract.upgraded",
          impact: "breaking",
          externalRef: { owner: OWNER, tag: "vault" },
        });
      }
    });

    it("stays quiet when a contract moves to shared code with the same hash", async () => {
      const hash = ledger.upload(EMITTER);
      ledger.deploy(A, runs(hash));
      monitor.watch(A);
      await monitor.poll();
      ledger.setTag(OWNER, "v1", hash);
      ledger.deploy(A, shares(OWNER, "v1"));
      await monitor.poll();
      expect(events).toEqual([]);
    });

    it("still reports an upgrade when the old code is gone", async () => {
      const old = ledger.upload(EMITTER);
      ledger.deploy(A, runs(old));
      monitor.watch(A);
      await monitor.poll();
      ledger.dropCode(old);
      ledger.deploy(A, runs(ledger.upload(REGISTRY)));
      await monitor.poll();
      expect(events).toMatchObject([{ type: "contract.upgraded", impact: "unknown", changes: [] }]);
      expect(errors).toHaveLength(1);
    });
  });

  describe("expiry", () => {
    it("reports expiring, expired and renewed once each", async () => {
      const hash = ledger.upload(EMITTER);
      ledger.deploy(A, runs(hash), 1200);
      monitor.watch(A);
      await monitor.poll();
      expect(events).toEqual([]);

      ledger.sequence = 1150;
      await monitor.poll();
      await monitor.poll();
      ledger.sequence = 1201;
      await monitor.poll();
      ledger.deploy(A, runs(hash), 5000);
      await monitor.poll();

      expect(events).toMatchObject([
        { type: "contract.expiring", entry: "instance", ledgersRemaining: 50 },
        { type: "contract.expired", entry: "instance", ledgersRemaining: 0 },
        { type: "contract.renewed", entry: "instance", ledgersRemaining: 3799 },
      ]);
    });

    it("is still live on its last ledger", async () => {
      ledger.deploy(A, runs(ledger.upload(EMITTER)), ledger.sequence);
      monitor.watch(A);
      await monitor.poll();
      expect(monitor.health(A)?.instance).toMatchObject({
        status: "expiring",
        ledgersRemaining: 0,
      });
    });

    it("reports a contract already in trouble on the first poll", async () => {
      ledger.deploy(A, runs(ledger.upload(EMITTER, 0)));
      monitor.watch(A);
      await monitor.poll();
      expect(events).toMatchObject([{ type: "contract.expired", entry: "code" }]);
      expect(monitor.health(A)?.status).toBe("expired");
    });

    it("reports an expiring shared code reference (CAP-85)", async () => {
      ledger.setTag(OWNER, "vault", ledger.upload(EMITTER), ledger.sequence + 10);
      ledger.deploy(A, shares(OWNER, "vault"));
      monitor.watch(A);
      await monitor.poll();
      expect(events).toMatchObject([
        { type: "contract.expiring", entry: "reference", ledgersRemaining: 10 },
      ]);
      expect(monitor.health(A)?.status).toBe("expiring");
    });

    it("tracks a Stellar Asset Contract, which has no code entry", async () => {
      ledger.deploy(A, xdr.ContractExecutable.contractExecutableStellarAsset());
      monitor.watch(A);
      await monitor.poll();
      expect(monitor.health(A)).toMatchObject({ status: "live" });
      expect(monitor.health(A)).not.toHaveProperty("code");
    });
  });

  describe("operation", () => {
    it("reports an RPC failure without inventing an expiry", async () => {
      ledger.deploy(A, runs(ledger.upload(EMITTER)));
      monitor.watch(A);
      await monitor.poll();
      const before = monitor.health(A);
      ledger.failure = new Error("rpc down");
      await expect(monitor.poll()).rejects.toThrow("rpc down");
      expect(events).toEqual([]);
      expect(monitor.health(A)).toEqual(before);
    });

    it("names a contract that does not exist and keeps checking the others", async () => {
      ledger.deploy(A, runs(ledger.upload(EMITTER)));
      monitor.watch(B);
      monitor.watch(A);
      await monitor.poll();
      expect(errors[0]?.message).toContain(B);
      expect(monitor.health(A)?.status).toBe("live");
    });

    it("keeps checking the others when one shared reference is unreadable", async () => {
      ledger.deploy(A, shares(OWNER, "missing"));
      ledger.deploy(B, runs(ledger.upload(EMITTER)));
      monitor.watch(A);
      monitor.watch(B);
      await monitor.poll();
      expect(errors[0]?.message).toContain(A);
      expect(monitor.health(A)).toBeUndefined();
      expect(monitor.health(B)?.status).toBe("live");
    });

    it("keeps polling on its interval after a failure, until stopped", async () => {
      vi.useFakeTimers();
      ledger.deploy(A, runs(ledger.upload(EMITTER)));
      monitor.watch(A);
      ledger.failure = new Error("rpc down");
      monitor.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(errors).toHaveLength(1);

      ledger.failure = undefined;
      await vi.advanceTimersByTimeAsync(1000);
      expect(monitor.health(A)?.status).toBe("live");

      monitor.stop();
      const { length } = ledger.requests;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(ledger.requests).toHaveLength(length);
    });

    it("splits large watch lists into requests of at most 200 keys", async () => {
      const hash = ledger.upload(EMITTER);
      for (let i = 0; i < 250; i++) {
        const id = StrKey.encodeContract(sha256(Buffer.from(String(i))));
        ledger.deploy(id, runs(hash));
        monitor.watch(id);
      }
      await monitor.poll();
      expect(ledger.requests).toEqual([200, 50, 1]);
    });

    it("returns one watcher per contract and forgets it on unwatch", async () => {
      ledger.deploy(A, runs(ledger.upload(EMITTER)));
      const watcher = monitor.watch(A);
      expect(monitor.watch(A)).toBe(watcher);
      await monitor.poll();
      monitor.unwatch(A);
      expect(watcher.stopped).toBe(true);
      expect(monitor.health(A)).toBeUndefined();
    });

    it("rejects an address that is not a contract", () => {
      expect(() => monitor.watch("GABC")).toThrow("not a contract address");
    });
  });
});
