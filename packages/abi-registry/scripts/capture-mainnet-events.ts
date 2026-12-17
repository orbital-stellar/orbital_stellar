#!/usr/bin/env npx tsx
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { StrKey, xdr } from "@stellar/stellar-sdk";

export const DEFAULT_MAINNET_RPC_URL = "https://mainnet.sorobanrpc.com";
export const DEFAULT_LOOKBACK_LEDGERS = 118_000;
export const DEFAULT_LIMIT = 50;
export const MAX_SYMBOLS_PER_REQUEST = 5;

export interface CapturedRpcEvent {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  contractId: string;
  topic: string[];
  value: string;
}

export interface CaptureOutput {
  source: {
    rpcUrl: string;
    capturedAt: string;
    contractId: string;
  };
  events: CapturedRpcEvent[];
}

export interface CaptureMainnetEventsOptions {
  contractId: string;
  symbols?: string[];
  limit?: number;
  startLedger?: number;
  rpcUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

interface RpcResponse<T> {
  result?: T;
  error?: { code?: number; message?: string };
}

interface GetEventsResult {
  events?: Array<Record<string, unknown>>;
  cursor?: string;
  latestLedger?: number;
  oldestLedger?: number;
}

async function rpcCall<T>(
  fetchImpl: typeof fetch,
  rpcUrl: string,
  method: string,
  params: Record<string, unknown>,
): Promise<T> {
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  if (!res.ok) {
    throw new Error(`RPC ${method} HTTP ${res.status}`);
  }

  const body = (await res.json()) as RpcResponse<T>;
  if (body.error) {
    throw new Error(`RPC ${method} error: ${body.error.message ?? JSON.stringify(body.error)}`);
  }
  if (!body.result) {
    throw new Error(`RPC ${method} returned empty result`);
  }
  return body.result;
}

function cursorLedger(cursor: string | undefined): number | null {
  if (!cursor) return null;
  const head = cursor.split("-")[0];
  if (!head) return null;
  try {
    // Soroban event TOID encodes ledger sequence in the upper 32 bits (>> 32).
    const toid = BigInt(head);
    return Number(toid >> 32n);
  } catch {
    return null;
  }
}

function copyEvent(raw: Record<string, unknown>): CapturedRpcEvent {
  return {
    id: String(raw.id ?? ""),
    ledger: Number(raw.ledger ?? 0),
    ledgerClosedAt: String(raw.ledgerClosedAt ?? ""),
    txHash: String(raw.txHash ?? ""),
    contractId: String(raw.contractId ?? ""),
    topic: Array.isArray(raw.topic) ? raw.topic.map(String) : [],
    value: String(raw.value ?? ""),
  };
}

/**
 * Pages Soroban RPC `getEvents` across the 10,000-ledger per-request scan limit
 * until `limit` events are collected or the cursor reaches `latestLedger`.
 */
export async function captureMainnetEvents(
  options: CaptureMainnetEventsOptions,
): Promise<CaptureOutput> {
  const {
    contractId,
    symbols = [],
    limit = DEFAULT_LIMIT,
    rpcUrl = DEFAULT_MAINNET_RPC_URL,
    fetchImpl = fetch,
    now = () => new Date(),
  } = options;

  if (!StrKey.isValidContract(contractId)) {
    throw new Error(`Invalid contract ID: ${contractId}`);
  }
  if (symbols.length > MAX_SYMBOLS_PER_REQUEST) {
    throw new Error(`At most ${MAX_SYMBOLS_PER_REQUEST} --symbol filters are allowed per request`);
  }

  const latestResp = await rpcCall<{ sequence: number }>(fetchImpl, rpcUrl, "getLatestLedger", {});
  let latestLedger = latestResp.sequence;
  let startLedger =
    options.startLedger !== undefined
      ? options.startLedger
      : Math.max(1, latestLedger - DEFAULT_LOOKBACK_LEDGERS);

  const filter: Record<string, unknown> = {
    type: "contract",
    contractIds: [contractId],
  };
  if (symbols.length > 0) {
    filter.topics = symbols.map((sym) => [xdr.ScVal.scvSymbol(sym).toXDR("base64"), "**"]);
  }

  const collected: CapturedRpcEvent[] = [];
  let cursor: string | undefined;

  for (;;) {
    const remaining = limit - collected.length;
    if (remaining <= 0) break;

    const params: Record<string, unknown> = {
      filters: [filter],
      pagination: cursor ? { cursor, limit: remaining } : { limit: remaining },
    };
    if (!cursor) {
      params.startLedger = startLedger;
    }

    let page: GetEventsResult;
    try {
      page = await rpcCall<GetEventsResult>(fetchImpl, rpcUrl, "getEvents", params);
    } catch (err) {
      // If startLedger is older than RPC retention, clamp once if the error doesn't
      // give us oldestLedger; otherwise surface the RPC error directly.
      throw err;
    }

    if (typeof page.latestLedger === "number") {
      latestLedger = page.latestLedger;
    }
    if (!cursor && typeof page.oldestLedger === "number" && startLedger < page.oldestLedger) {
      startLedger = page.oldestLedger;
    }

    for (const raw of page.events ?? []) {
      collected.push(copyEvent(raw));
      if (collected.length >= limit) break;
    }
    if (collected.length >= limit) break;

    if (!page.cursor || page.cursor === cursor) break;
    cursor = page.cursor;

    const cLedger = cursorLedger(cursor);
    if (cLedger !== null && cLedger >= latestLedger) break;
  }

  return {
    source: {
      rpcUrl,
      capturedAt: now().toISOString(),
      contractId,
    },
    events: collected,
  };
}

function parseArgs(argv: string[]): {
  contractId: string;
  symbols: string[];
  limit: number;
  startLedger?: number;
  rpcUrl: string;
  out?: string;
} {
  let contractId = "";
  const symbols: string[] = [];
  let limit = DEFAULT_LIMIT;
  let startLedger: number | undefined;
  let rpcUrl = DEFAULT_MAINNET_RPC_URL;
  let out: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--contract") contractId = argv[++i] ?? "";
    else if (arg === "--symbol") symbols.push(argv[++i] ?? "");
    else if (arg === "--limit") limit = Number(argv[++i]);
    else if (arg === "--start-ledger") startLedger = Number(argv[++i]);
    else if (arg === "--rpc-url") rpcUrl = argv[++i] ?? DEFAULT_MAINNET_RPC_URL;
    else if (arg === "--out") out = argv[++i];
  }

  if (!contractId) {
    throw new Error("Missing required --contract <C...> argument");
  }
  return { contractId, symbols, limit, startLedger, rpcUrl, out };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = parseArgs(process.argv.slice(2));
  const output = await captureMainnetEvents(opts);
  const json = JSON.stringify(output, null, 2) + "\n";
  if (opts.out) {
    writeFileSync(opts.out, json, "utf-8");
  } else {
    process.stdout.write(json);
  }
}
