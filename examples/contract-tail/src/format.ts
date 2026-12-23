import { scValToNative, xdr } from "@stellar/stellar-sdk";

/**
 * pulse-core 0.2.0 delivers topics and data only as JSON ScVals on `raw`
 * (`topicJson` / `valueJson`), despite its types. Later versions fill `topics`
 * and `data` with base64 XDR. Both are handled.
 */
export type TailEvent = {
  ledger?: number;
  txHash?: string;
  topics?: string[];
  data?: unknown;
  decodedData?: unknown;
  raw?: { topicJson?: unknown[]; valueJson?: unknown };
};

const SCALARS = new Set(
  "address bool bytes i32 i64 i128 i256 string symbol u32 u64 u128 u256".split(" "),
);

/** `{"symbol":"fee"}` -> `"fee"`; base64 XDR -> its native value. */
function plain(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      return scValToNative(xdr.ScVal.fromXDR(value, "base64"));
    } catch {
      return value;
    }
  }
  if (value && typeof value === "object") {
    const { map, vec } = value as { map?: { key: unknown; val: unknown }[]; vec?: unknown[] };
    if (map) return Object.fromEntries(map.map((e) => [String(plain(e.key)), plain(e.val)]));
    if (vec) return vec.map(plain);
    const entries = Object.entries(value);
    if (entries.length === 1 && SCALARS.has(entries[0]![0])) {
      return entries[0]![1];
    }
  }
  return value;
}

/** JSON.stringify that survives the BigInts Soroban integers decode to. */
function show(value: unknown): string {
  return JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "-";
}

export function formatEvent(event: TailEvent): string {
  const topics = (event.raw?.topicJson ?? event.topics ?? []).map(plain);
  const payload = plain(event.decodedData ?? event.raw?.valueJson ?? event.data);
  const tx = event.txHash ? event.txHash.slice(0, 8) : "--------";
  return `ledger ${event.ledger ?? "?"}  tx ${tx}  ${topics.join(" ")}  ${show(payload)}`;
}
