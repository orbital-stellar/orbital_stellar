import { useEffect, useRef, useState } from "react";
import type {
  ContractHealth,
  ContractLifecycleEvent,
  Network,
  NormalizedEvent,
} from "@orbital-stellar/pulse-core";
import { acquireContractHealthConnection } from "./connectionPool.js";

/** Configuration for {@link useContractHealth}. */
export type ContractHealthConfig = {
  /** Base URL of the Orbital server. */
  serverUrl: string;
  /** Contract to watch (C…). Pass null to stay disconnected, e.g. before input. */
  contractId: string | null;
  /** Network the contract is deployed on. The server's default applies when unset. */
  network?: Network;
  /** API key forwarded as the `token` query parameter. */
  token?: string;
  /** Send cookies with the stream request. */
  withCredentials?: boolean;
  /** Called for every upgrade, expiry and renewal, e.g. to show a toast. */
  onEvent?: (event: ContractLifecycleEvent) => void;
};

/** State returned by {@link useContractHealth}. */
export type ContractHealthState = {
  /** Latest snapshot: running code and time left. Null until the first arrives. */
  health: ContractHealth | null;
  /** Most recent upgrade, expiry or renewal seen since mounting. */
  lastEvent: ContractLifecycleEvent | null;
  connected: boolean;
  error: string | null;
};

const INITIAL_STATE: ContractHealthState = {
  health: null,
  lastEvent: null,
  connected: false,
  error: null,
};

/**
 * Live upgrade and expiry status of one contract: which code it runs, how long
 * its ledger entries have left, and whether an upgrade broke its interface.
 *
 * Components watching the same contract share one connection.
 *
 * @example
 * const { health, lastEvent } = useContractHealth({ serverUrl: "/api", contractId });
 * if (lastEvent?.type === "contract.upgraded" && lastEvent.impact === "breaking") {
 *   return <Banner>{lastEvent.changes[0]?.detail}</Banner>;
 * }
 */
export function useContractHealth(config: ContractHealthConfig): ContractHealthState {
  const { serverUrl, contractId, network, token, withCredentials, onEvent } = config;
  const [state, setState] = useState<ContractHealthState>(INITIAL_STATE);

  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  });

  useEffect(() => {
    setState(INITIAL_STATE);
    if (!contractId) return;

    const connection = acquireContractHealthConnection(
      { serverUrl, contractId, network, token, withCredentials },
      {
        onOpen: () => setState((prev) => ({ ...prev, connected: true, error: null })),
        onEvent: (frame: NormalizedEvent | ContractHealth) => {
          switch (frame.type) {
            case "contract.health":
              setState((prev) => ({ ...prev, health: frame }));
              return;
            case "contract.upgraded":
            case "contract.expiring":
            case "contract.expired":
            case "contract.renewed":
              setState((prev) => ({ ...prev, lastEvent: frame }));
              onEventRef.current?.(frame);
          }
        },
        onParseError: () => setState((prev) => ({ ...prev, error: "Failed to parse event" })),
        onError: () =>
          setState((prev) => ({
            ...prev,
            connected: false,
            error: "Connection lost - retrying...",
          })),
        onAuthExpired: () =>
          setState((prev) => ({ ...prev, connected: false, error: "Token expired" })),
      },
    );
    if (connection.connected) setState((prev) => ({ ...prev, connected: true }));

    return () => connection.unsubscribe();
  }, [serverUrl, contractId, network, token, withCredentials]);

  return state;
}
