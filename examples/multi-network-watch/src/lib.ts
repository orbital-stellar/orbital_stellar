import { StrKey } from "@stellar/stellar-sdk";

export type Watched = { testnet: string[]; mainnet: string[] };

export function parseEnv(env: Record<string, string | undefined>): Watched {
  const read = (name: string) =>
    (env[name] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((address) => {
        if (!StrKey.isValidEd25519PublicKey(address)) {
          throw new Error(`${name}: invalid address ${address}`);
        }
        return address;
      });
  const watched = { testnet: read("TESTNET_ADDRESSES"), mainnet: read("MAINNET_ADDRESSES") };
  if (watched.testnet.length + watched.mainnet.length === 0) {
    throw new Error("set TESTNET_ADDRESSES or MAINNET_ADDRESSES");
  }
  return watched;
}

export function formatEvent(event: {
  type: string;
  network?: string;
  amount?: string;
  asset?: string;
}): string {
  const amount = event.amount ? ` ${event.amount} ${event.asset ?? ""}` : "";
  return `[${event.network ?? "?"}] ${event.type}${amount}`.trimEnd();
}

export function formatStatus(status: {
  networks?: Partial<Record<string, { horizon: { running: boolean; reconnectAttempt: number } }>>;
}): string {
  return Object.entries(status.networks ?? {})
    .map(([network, s]) => {
      const horizon = s!.horizon;
      const state = horizon.running && horizon.reconnectAttempt === 0;
      return `${network}: ${state ? "connected" : "reconnecting"}`;
    })
    .join(" | ");
}
