/**
 * Watches deployed contracts for the two things that silently break an
 * integration: the code changing, and the ledger entries expiring.
 *
 * Neither is reliably visible in the event stream. Expiry emits nothing, and a
 * CAP-85 owner updating a shared code reference changes every contract using it
 * without any of them emitting an event. Both are visible in ledger state, so
 * this polls `getLedgerEntries` and reports the differences on a `Watcher` -
 * which means `WebhookDelivery` can sign, retry and dead-letter them unchanged.
 */

import { Address, Contract, rpc, xdr } from "@stellar/stellar-sdk";
import { diffSpecs, parseWasmSpec } from "@orbital-stellar/abi-registry";
import { Watcher } from "./Watcher.js";
import { isContractAddress } from "./address.js";
import { withTimestampDate } from "./timestampDate.js";
import type { ContractAddress } from "./address.js";
import type {
  ContractEntryKind,
  ContractExpiryEvent,
  ContractLifecycleEvent,
  ContractUpgradedEvent,
  ExternalCodeRef,
} from "./index.js";

/** The subset of `rpc.Server` the monitor calls. */
export type ContractMonitorServer = Pick<rpc.Server, "getLedgerEntries" | "getContractWasmByHash">;

/** Configuration for {@link ContractMonitor}. */
export type ContractMonitorConfig = {
  /** Stellar RPC endpoint of the network the contracts are deployed on. */
  rpcUrl: string;
  /** Time between polls once started. Defaults to 30 seconds. */
  pollIntervalMs?: number;
  /**
   * Report `contract.expiring` once fewer than this many ledgers remain.
   * Defaults to 120,960, about seven days at five seconds per ledger.
   */
  expiringWithinLedgers?: number;
  /** Called when a poll fails. State is kept, so nothing is misreported. */
  onError?: (error: Error) => void;
  /** RPC client override, for tests or custom transports. */
  server?: ContractMonitorServer;
};

/** Lifetime state of one ledger entry. */
export type ContractHealthStatus = "live" | "expiring" | "expired";

/** Lifetime of one ledger entry a contract depends on. */
export type ContractEntryHealth = {
  status: ContractHealthStatus;
  liveUntilLedger: number;
  ledgersRemaining: number;
};

/** Snapshot of a watched contract, as of the last successful poll. */
export type ContractHealth = {
  type: "contract.health";
  contractId: ContractAddress;
  /** The worst status among the entries below. */
  status: ContractHealthStatus;
  instance: ContractEntryHealth;
  /** Absent for Stellar Asset Contracts, which run built-in code. */
  code?: ContractEntryHealth;
  /** Present only for contracts running a CAP-85 shared code reference. */
  reference?: ContractEntryHealth;
  /** Hex hash of the running code. Absent for Stellar Asset Contracts. */
  wasmHash?: string;
  externalRef?: ExternalCodeRef;
  ledger: number;
  timestamp: string;
};

type Observation = {
  instance: number;
  code?: { hash: string; liveUntil: number };
  reference?: number;
  externalRef?: ExternalCodeRef;
};

type LedgerEntry = rpc.Api.LedgerEntryResult;

const DEFAULT_POLL_INTERVAL_MS = 30_000;
const DEFAULT_EXPIRING_WITHIN_LEDGERS = 7 * 17_280;
/** `getLedgerEntries` accepts at most this many keys per request. */
const MAX_KEYS_PER_REQUEST = 200;
const STATUS_RANK: Record<ContractHealthStatus, number> = { live: 0, expiring: 1, expired: 2 };
const ENTRY_KINDS = ["instance", "code", "reference"] as const satisfies ContractEntryKind[];

function parseContractId(value: string): ContractAddress {
  if (!isContractAddress(value)) throw new Error(`"${value}" is not a contract address`);
  return value;
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function codeKey(hash: Buffer): xdr.LedgerKey {
  return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash }));
}

function externalRefKey(ref: xdr.ContractExecutableExternalRef): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: ref.executableOwner(),
      key: xdr.ScVal.scvExecutableTag(ref.tag()),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
}

/**
 * Polls contracts and reports upgrades and expiry.
 *
 * @example
 * const monitor = new ContractMonitor({ rpcUrl: "https://mainnet.sorobanrpc.com" });
 * monitor.watch("CBQD...").on("contract.upgraded", (event) => {
 *   if (event.impact === "breaking") page(event.changes[0]?.detail);
 * });
 * new WebhookDelivery(monitor.all, { url, secret });
 * monitor.start();
 */
export class ContractMonitor {
  /** Receives every event for every watched contract. */
  readonly all = new Watcher("*");

  private readonly server: ContractMonitorServer;
  private readonly pollIntervalMs: number;
  private readonly expiringWithinLedgers: number;
  private readonly onError: (error: Error) => void;
  private readonly watchers = new Map<ContractAddress, Watcher>();
  private readonly snapshots = new Map<ContractAddress, ContractHealth>();
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight?: Promise<void>;
  private running = false;

  constructor(config: ContractMonitorConfig) {
    this.server = config.server ?? new rpc.Server(config.rpcUrl);
    this.pollIntervalMs = config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.expiringWithinLedgers = config.expiringWithinLedgers ?? DEFAULT_EXPIRING_WITHIN_LEDGERS;
    this.onError =
      config.onError ??
      ((error) => console.warn(`[pulse-core] contract monitor poll failed: ${error.message}`));
  }

  /**
   * Starts watching a contract; calling it again returns the same `Watcher`.
   * The first poll records the running code as the baseline, so only later
   * upgrades are reported. A contract already expiring is reported at once.
   *
   * @throws If `contractId` is not a valid contract address.
   */
  watch(contractId: string): Watcher {
    const id = parseContractId(contractId);
    let watcher = this.watchers.get(id);
    if (!watcher) {
      watcher = new Watcher(id);
      this.watchers.set(id, watcher);
    }
    return watcher;
  }

  /** Stops watching a contract, stops its `Watcher` and forgets its baseline. */
  unwatch(contractId: string): void {
    const id = parseContractId(contractId);
    this.watchers.get(id)?.stop();
    this.watchers.delete(id);
    this.snapshots.delete(id);
  }

  /** Latest snapshot, or `undefined` before the first poll that found it. */
  health(contractId: string): ContractHealth | undefined {
    return this.snapshots.get(parseContractId(contractId));
  }

  /** Begins polling immediately, then every `pollIntervalMs`. Idempotent. */
  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = async (): Promise<void> => {
      try {
        await this.poll();
      } catch (error) {
        this.onError(toError(error));
      }
      if (this.running) this.timer = setTimeout(() => void loop(), this.pollIntervalMs);
    };
    void loop();
  }

  /** Stops polling and every `Watcher`. */
  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
    for (const watcher of this.watchers.values()) watcher.stop();
    this.all.stop();
  }

  /**
   * Checks every watched contract once. Concurrent calls share one check.
   *
   * @throws If the RPC cannot be read. Snapshots are left as they were.
   */
  poll(): Promise<void> {
    this.inFlight ??= this.check().finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  }

  private async check(): Promise<void> {
    const ids = [...this.watchers.keys()];
    if (ids.length === 0) return;

    const { observations, ledger } = await this.observe(ids);
    for (const id of ids) {
      const observed = observations.get(id);
      if (!observed) continue;
      const before = this.snapshots.get(id);
      const after = this.snapshot(id, observed, ledger);
      const events: ContractLifecycleEvent[] = [];
      if (before?.wasmHash && after.wasmHash && before.wasmHash !== after.wasmHash) {
        events.push(await this.describeUpgrade(before.wasmHash, after.wasmHash, after));
      }
      events.push(...this.describeExpiry(before, after));

      // The contract may have been unwatched while the RPC was being read.
      const watcher = this.watchers.get(id);
      if (!watcher) continue;
      this.snapshots.set(id, after);
      for (const event of events) {
        for (const target of [watcher, this.all]) {
          target.emit(event.type, event);
          target.emit("*", event);
        }
      }
    }
  }

  private async readEntries(
    keys: xdr.LedgerKey[],
  ): Promise<{ entries: Map<string, LedgerEntry>; ledger: number }> {
    const unique = new Map(keys.map((key) => [key.toXDR("base64"), key]));
    const list = [...unique.values()];
    const entries = new Map<string, LedgerEntry>();
    let ledger = 0;
    for (let i = 0; i < list.length; i += MAX_KEYS_PER_REQUEST) {
      const page = await this.server.getLedgerEntries(...list.slice(i, i + MAX_KEYS_PER_REQUEST));
      ledger = Math.max(ledger, page.latestLedger);
      for (const entry of page.entries) entries.set(entry.key.toXDR("base64"), entry);
    }
    return { entries, ledger };
  }

  private async observe(
    ids: ContractAddress[],
  ): Promise<{ observations: Map<ContractAddress, Observation>; ledger: number }> {
    const instanceKeys = new Map(ids.map((id) => [id, new Contract(id).getFootprint()]));
    const instances = await this.readEntries([...instanceKeys.values()]);

    const observations = new Map<ContractAddress, Observation>();
    const hashes = new Map<ContractAddress, Buffer>();
    const refs = new Map<ContractAddress, xdr.LedgerKey>();
    for (const [id, key] of instanceKeys) {
      const entry = instances.entries.get(key.toXDR("base64"));
      if (!entry) {
        this.onError(new Error(`contract ${id} was not found on this network`));
        continue;
      }
      const observation: Observation = { instance: entry.liveUntilLedgerSeq ?? 0 };
      observations.set(id, observation);

      const executable = entry.val.contractData().val().instance().executable();
      switch (executable.switch().name) {
        case "contractExecutableWasm":
          hashes.set(id, executable.wasmHash());
          break;
        case "contractExecutableExternalRef": {
          const ref = executable.externalRef();
          refs.set(id, externalRefKey(ref));
          observation.externalRef = {
            owner: Address.fromScAddress(ref.executableOwner()).toString(),
            tag: ref.tag().toString(),
          };
          break;
        }
      }
    }

    if (refs.size > 0) {
      const { entries } = await this.readEntries([...refs.values()]);
      for (const [id, key] of refs) {
        const entry = entries.get(key.toXDR("base64"));
        // Dropping the contract for this poll keeps its last known state, and
        // stops one unreadable reference from blinding every other contract.
        if (!entry) {
          observations.delete(id);
          this.onError(new Error(`the shared code reference used by ${id} could not be read`));
          continue;
        }
        observations.get(id)!.reference = entry.liveUntilLedgerSeq ?? 0;
        hashes.set(id, entry.val.contractData().val().bytes());
      }
    }

    const code = await this.readEntries([...hashes.values()].map(codeKey));
    for (const [id, hash] of hashes) {
      const entry = code.entries.get(codeKey(hash).toXDR("base64"));
      observations.get(id)!.code = {
        hash: hash.toString("hex"),
        liveUntil: entry?.liveUntilLedgerSeq ?? 0,
      };
    }
    return { observations, ledger: Math.max(instances.ledger, code.ledger) };
  }

  private entryHealth(liveUntilLedger: number, ledger: number): ContractEntryHealth {
    const ledgersRemaining = Math.max(0, liveUntilLedger - ledger);
    const status =
      liveUntilLedger < ledger
        ? "expired"
        : ledgersRemaining < this.expiringWithinLedgers
          ? "expiring"
          : "live";
    return { status, liveUntilLedger, ledgersRemaining };
  }

  private snapshot(
    contractId: ContractAddress,
    observed: Observation,
    ledger: number,
  ): ContractHealth {
    const entries: Pick<ContractHealth, ContractEntryKind> = {
      instance: this.entryHealth(observed.instance, ledger),
      ...(observed.code ? { code: this.entryHealth(observed.code.liveUntil, ledger) } : {}),
      ...(observed.reference !== undefined
        ? { reference: this.entryHealth(observed.reference, ledger) }
        : {}),
    };
    const status = Object.values(entries)
      .map((entry) => entry.status)
      .reduce((a, b) => (STATUS_RANK[b] > STATUS_RANK[a] ? b : a));
    return {
      type: "contract.health",
      contractId,
      status,
      ...entries,
      ...(observed.code ? { wasmHash: observed.code.hash } : {}),
      ...(observed.externalRef ? { externalRef: observed.externalRef } : {}),
      ledger,
      timestamp: new Date().toISOString(),
    };
  }

  private describeExpiry(
    before: ContractHealth | undefined,
    after: ContractHealth,
  ): ContractExpiryEvent[] {
    const events: ContractExpiryEvent[] = [];
    for (const entry of ENTRY_KINDS) {
      const now = after[entry];
      if (!now) continue;
      const previous = before?.[entry]?.status ?? "live";
      if (now.status === previous) continue;
      events.push(
        withTimestampDate({
          type: now.status === "live" ? "contract.renewed" : `contract.${now.status}`,
          contractId: after.contractId,
          entry,
          liveUntilLedger: now.liveUntilLedger,
          ledgersRemaining: now.ledgersRemaining,
          ledger: after.ledger,
          timestamp: after.timestamp,
          raw: { source: "ledger_entries" },
        } as const),
      );
    }
    return events;
  }

  private async describeUpgrade(
    previousWasmHash: string,
    wasmHash: string,
    after: ContractHealth,
  ): Promise<ContractUpgradedEvent> {
    const verdict = await this.compareCode(previousWasmHash, wasmHash);
    return withTimestampDate({
      type: "contract.upgraded",
      contractId: after.contractId,
      previousWasmHash,
      wasmHash,
      ...verdict,
      ...(after.externalRef ? { externalRef: after.externalRef } : {}),
      ledger: after.ledger,
      timestamp: after.timestamp,
      raw: { source: "ledger_entries" },
    } as const);
  }

  /** An upgrade that cannot be explained is still an upgrade worth reporting. */
  private async compareCode(
    before: string,
    after: string,
  ): Promise<Pick<ContractUpgradedEvent, "impact" | "changes">> {
    try {
      const [previous, next] = await Promise.all([
        this.server.getContractWasmByHash(before, "hex"),
        this.server.getContractWasmByHash(after, "hex"),
      ]);
      return diffSpecs(parseWasmSpec(previous), parseWasmSpec(next));
    } catch (error) {
      this.onError(toError(error));
      return { impact: "unknown", changes: [] };
    }
  }
}
