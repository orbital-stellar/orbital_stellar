import "server-only";

import { ContractMonitor, type Network, type Watcher } from "@orbital-stellar/pulse-core";
import { SOROBAN_RPC_URLS } from "@/lib/engine";

type Shared = { monitor: ContractMonitor; viewers: Map<string, number> };

const g = globalThis as unknown as { __orbitalContractMonitors?: Map<Network, Shared> };

const POLL_INTERVAL_MS = 10_000;
/**
 * How long a contract stays watched after its last viewer leaves. Demo streams
 * are cut every 25 seconds and the browser reconnects; forgetting the running
 * code in that gap would miss an upgrade that landed inside it.
 */
const LINGER_MS = 60_000;

function shared(network: Network): Shared {
  g.__orbitalContractMonitors ??= new Map();
  let entry = g.__orbitalContractMonitors.get(network);
  if (!entry) {
    const monitor = new ContractMonitor({
      rpcUrl: SOROBAN_RPC_URLS[network],
      pollIntervalMs: POLL_INTERVAL_MS,
    });
    monitor.start();
    entry = { monitor, viewers: new Map() };
    g.__orbitalContractMonitors.set(network, entry);
  }
  return entry;
}

export type WatchedContract = {
  monitor: ContractMonitor;
  watcher: Watcher;
  release: () => void;
};

/** Watches a contract on behalf of one viewer; call `release` when they leave. */
export function watchContract(network: Network, contractId: string): WatchedContract {
  const { monitor, viewers } = shared(network);
  viewers.set(contractId, (viewers.get(contractId) ?? 0) + 1);
  const watcher = monitor.watch(contractId);

  let released = false;
  return {
    monitor,
    watcher,
    release: () => {
      if (released) return;
      released = true;
      viewers.set(contractId, (viewers.get(contractId) ?? 1) - 1);
      setTimeout(() => {
        if (viewers.get(contractId) !== 0) return;
        viewers.delete(contractId);
        monitor.unwatch(contractId);
      }, LINGER_MS).unref();
    },
  };
}
